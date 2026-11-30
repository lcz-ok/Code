package com.lczok.code;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.BufferedReader;
import java.io.OutputStreamWriter;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 内置终端：使用 Android 系统自带的 /system/bin/sh（mksh）维持一个常驻 shell 会话。
 * 不依赖 Termux、不需要下载任何可执行文件；命令在应用沙箱内运行。
 */
@CapacitorPlugin(name = "Terminal")
public class TerminalPlugin extends Plugin {

    private static final String TAG = "CodeTerminal";
    private static final int MAX_OUTPUT = 200 * 1024;
    private static final int MAX_READ = 2 * 1024 * 1024;
    private static final int READ_LIMIT = 120000;
    private static final Set<String> SKIP_DIRS = new HashSet<>(Arrays.asList(
        "node_modules", ".git", ".svn", ".hg", "dist", "build", "out", "release",
        ".next", ".nuxt", ".cache", ".gradle", ".idea", ".vscode", "__pycache__",
        ".venv", "venv", "target", "coverage"
    ));

    private Process process;
    private BufferedWriter writer;
    private Thread readerThread;
    private String marker;
    private String cwd;
    private String currentRunId;
    private boolean busy;
    private int outputBytes;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable timeoutTask;

    private File homeDir() {
        File home = new File(getContext().getFilesDir(), "home");
        if (!home.exists()) home.mkdirs();
        return home;
    }

    private File workspaceDir() {
        File dir = new File(homeDir(), "code-workspace");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private synchronized void startShell() throws IOException {
        destroyShell();
        File home = homeDir();
        workspaceDir();

        ProcessBuilder builder = new ProcessBuilder("/system/bin/sh");
        builder.directory(home);
        builder.redirectErrorStream(true);
        Map<String, String> env = builder.environment();
        env.put("HOME", home.getAbsolutePath());
        File tmp = new File(getContext().getCacheDir(), "tmp");
        if (!tmp.exists()) tmp.mkdirs();
        env.put("TMPDIR", tmp.getAbsolutePath());
        env.put("PATH", "/system/bin:/system/xbin:/vendor/bin");
        env.put("TERM", "dumb");
        env.put("PS1", "");
        env.remove("LD_PRELOAD");

        process = builder.start();
        writer = new BufferedWriter(new OutputStreamWriter(process.getOutputStream(), "UTF-8"));
        cwd = home.getAbsolutePath();
        marker = "__CODE_TERM_" + UUID.randomUUID().toString().replace("-", "") + "__";
        busy = false;
        currentRunId = null;
        outputBytes = 0;

        readerThread = new Thread(this::readLoop, "code-terminal-reader");
        readerThread.setDaemon(true);
        readerThread.start();
    }

    private synchronized void destroyShell() {
        try {
            if (process != null) process.destroy();
        } catch (Exception ignored) { /* ignore */ }
        process = null;
        writer = null;
    }

    private void readLoop() {
        Process owner = process;
        String sessionMarker = marker;
        try {
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(owner.getInputStream(), "UTF-8"));
            String line;
            while ((line = reader.readLine()) != null) {
                boolean current;
                synchronized (this) { current = process == owner; }
                if (!current) continue;
                if (sessionMarker != null && line.startsWith(sessionMarker)) {
                    handleDoneLine(line, sessionMarker);
                    continue;
                }
                emitOutput(line + "\n");
            }
        } catch (Exception e) {
            Log.w(TAG, "reader stopped: " + e.getMessage());
        }
        synchronized (this) {
            if (process == owner) {
                if (busy && currentRunId != null) {
                    emitDone(currentRunId, -1, cwd);
                }
                busy = false;
                currentRunId = null;
            }
        }
    }

    private synchronized void handleDoneLine(String line, String sessionMarker) {
        String rest = line.substring(sessionMarker.length());
        if (rest.startsWith(":")) rest = rest.substring(1);
        int split = rest.indexOf(':');
        int code = -1;
        String newCwd = rest;
        if (split >= 0) {
            try {
                code = Integer.parseInt(rest.substring(0, split));
            } catch (NumberFormatException ignored) { /* ignore */ }
            newCwd = rest.substring(split + 1);
        }
        if (newCwd != null && newCwd.startsWith("/")) cwd = newCwd;
        String runId = currentRunId;
        busy = false;
        currentRunId = null;
        outputBytes = 0;
        if (timeoutTask != null) {
            handler.removeCallbacks(timeoutTask);
            timeoutTask = null;
        }
        emitDone(runId, code, cwd);
    }

    private void emitOutput(String text) {
        String runId;
        synchronized (this) {
            if (outputBytes > MAX_OUTPUT) return;
            outputBytes += text.length();
            runId = currentRunId;
        }
        JSObject data = new JSObject();
        data.put("type", "output");
        data.put("id", runId == null ? "" : runId);
        data.put("data", text);
        notifyEvent(data);
    }

    private void emitDone(String runId, int code, String dir) {
        JSObject data = new JSObject();
        data.put("type", "done");
        data.put("id", runId == null ? "" : runId);
        data.put("code", code);
        data.put("cwd", dir == null ? "" : dir);
        notifyEvent(data);
    }

    private void notifyEvent(JSObject data) {
        try {
            if (getActivity() != null) {
                getActivity().runOnUiThread(() -> {
                    try { notifyListeners("terminalEvent", data); } catch (Exception ignored) { /* ignore */ }
                });
            } else {
                notifyListeners("terminalEvent", data);
            }
        } catch (Exception ignored) { /* ignore */ }
    }

    @PluginMethod
    public void status(PluginCall call) {
        File home = homeDir();
        JSObject ret = new JSObject();
        ret.put("available", true);
        ret.put("home", home.getAbsolutePath());
        ret.put("workspace", workspaceDir().getAbsolutePath());
        synchronized (this) {
            ret.put("cwd", cwd == null ? home.getAbsolutePath() : cwd);
            ret.put("busy", busy);
        }
        ret.put("shell", "/system/bin/sh");
        call.resolve(ret);
    }

    @PluginMethod
    public void start(PluginCall call) {
        try {
            synchronized (this) {
                if (process == null || !process.isAlive()) startShell();
            }
            JSObject ret = new JSObject();
            ret.put("home", homeDir().getAbsolutePath());
            ret.put("workspace", workspaceDir().getAbsolutePath());
            synchronized (this) {
                ret.put("cwd", cwd == null ? homeDir().getAbsolutePath() : cwd);
            }
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("终端启动失败：" + e.getMessage());
        }
    }

    @PluginMethod
    public void exec(PluginCall call) {
        String command = call.getString("command", "");
        String runId = call.getString("id", "");
        if (command == null || command.trim().isEmpty()) {
            call.reject("命令不能为空");
            return;
        }
        if (runId == null || runId.isEmpty()) {
            runId = "term_" + System.currentTimeMillis();
        }
        try {
            synchronized (this) {
                if (process == null || !process.isAlive()) startShell();
                if (busy) {
                    call.reject("终端正在执行命令，请稍候");
                    return;
                }
                busy = true;
                currentRunId = runId;
                outputBytes = 0;
                writer.write(command);
                writer.write("\n");
                writer.write("printf '\\n" + marker + ":%s:%s\\n' \"$?\" \"$PWD\"\n");
                writer.flush();

                final String timeoutRunId = runId;
                if (timeoutTask != null) handler.removeCallbacks(timeoutTask);
                timeoutTask = () -> {
                    boolean shouldStop;
                    synchronized (this) { shouldStop = timeoutRunId.equals(currentRunId); }
                    if (!shouldStop) return;
                    emitOutput("\n[命令超过 10 分钟，已终止]\n");
                    emitDone(timeoutRunId, -1, cwd);
                    synchronized (this) {
                        busy = false;
                        currentRunId = null;
                        timeoutTask = null;
                    }
                    destroyShell();
                    try { startShell(); } catch (Exception ignored) { /* ignore */ }
                };
                handler.postDelayed(timeoutTask, 10 * 60 * 1000);
            }
            JSObject ret = new JSObject();
            ret.put("id", runId);
            call.resolve(ret);
        } catch (Exception e) {
            synchronized (this) {
                busy = false;
                currentRunId = null;
            }
            call.reject("终端写入失败：" + e.getMessage());
        }
    }

    @PluginMethod
    public void interrupt(PluginCall call) {
        String runId;
        synchronized (this) {
            runId = currentRunId;
            busy = false;
            currentRunId = null;
        }
        if (runId != null) emitDone(runId, -1, cwd);
        destroyShell();
        try {
            startShell();
        } catch (Exception e) {
            call.reject("终端重启失败：" + e.getMessage());
            return;
        }
        JSObject ret = new JSObject();
        ret.put("cwd", cwd);
        call.resolve(ret);
    }

    /* ---------------- 文件操作（限制在应用 home 目录内） ---------------- */

    private File resolveInside(String path) throws IOException {
        File base = workspaceDir();
        File target = (path == null || path.isEmpty() || ".".equals(path))
            ? base : new File(base, path);
        String basePath = base.getCanonicalPath();
        String targetPath = target.getCanonicalPath();
        if (!targetPath.equals(basePath) && !targetPath.startsWith(basePath + File.separator)) {
            throw new IOException("路径超出终端工作区");
        }
        return target;
    }

    private String toRelative(File file) throws IOException {
        String basePath = workspaceDir().getCanonicalPath();
        String full = file.getCanonicalPath();
        if (full.equals(basePath)) return ".";
        return full.substring(basePath.length() + 1).replace(File.separatorChar, '/');
    }

    private void walk(File dir, int depth, int maxDepth, java.util.List<JSObject> out, int limit) throws IOException {
        if (depth > maxDepth || out.size() >= limit) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        Arrays.sort(children, (a, b) -> {
            if (a.isDirectory() != b.isDirectory()) return a.isDirectory() ? -1 : 1;
            return a.getName().compareToIgnoreCase(b.getName());
        });
        for (File child : children) {
            if (out.size() >= limit) return;
            JSObject item = new JSObject();
            String rel = toRelative(child);
            item.put("path", rel);
            if (child.isDirectory()) {
                if (SKIP_DIRS.contains(child.getName())) {
                    item.put("type", "dir");
                    item.put("skipped", true);
                    item.put("path", rel + "/");
                } else {
                    item.put("type", "dir");
                    item.put("path", rel + "/");
                    out.add(item);
                    walk(child, depth + 1, maxDepth, out, limit);
                    continue;
                }
            } else {
                item.put("type", "file");
                item.put("size", child.length());
            }
            out.add(item);
        }
    }

    @PluginMethod
    public void listFiles(PluginCall call) {
        try {
            String path = call.getString("path", ".");
            Integer depthValue = call.getInt("depth", 2);
            int depth = Math.max(1, Math.min(4, depthValue == null ? 2 : depthValue));
            File dir = resolveInside(path);
            if (!dir.exists()) throw new IOException("目录不存在：" + path);
            if (!dir.isDirectory()) throw new IOException("不是目录：" + path);
            java.util.List<JSObject> entries = new java.util.ArrayList<>();
            walk(dir, 0, depth, entries, 500);
            JSArray array = new JSArray();
            for (JSObject entry : entries) array.put(entry);
            JSObject ret = new JSObject();
            ret.put("root", workspaceDir().getAbsolutePath());
            ret.put("path", toRelative(dir));
            ret.put("entries", array);
            ret.put("truncated", entries.size() >= 500);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "列目录失败" : e.getMessage());
        }
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        try {
            String path = call.getString("path", "");
            if (path == null || path.isEmpty()) throw new IOException("缺少文件路径");
            File file = resolveInside(path);
            if (!file.exists()) throw new IOException("文件不存在：" + path);
            if (!file.isFile()) throw new IOException("不是文件：" + path);
            if (file.length() > MAX_READ) throw new IOException("文件超过 2MB，已拒绝读取");

            FileInputStream in = new FileInputStream(file);
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int read;
            while ((read = in.read(chunk)) != -1) buffer.write(chunk, 0, read);
            in.close();

            byte[] bytes = buffer.toByteArray();
            for (byte b : bytes) {
                if (b == 0) throw new IOException("该文件看起来是二进制文件，无法读取");
            }
            String content = new String(bytes, "UTF-8");
            boolean truncated = content.length() > READ_LIMIT;
            JSObject ret = new JSObject();
            ret.put("path", toRelative(file));
            ret.put("content", truncated ? content.substring(0, READ_LIMIT) : content);
            ret.put("truncated", truncated);
            ret.put("bytes", file.length());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "读取失败" : e.getMessage());
        }
    }

    @PluginMethod
    public void writeFile(PluginCall call) {
        try {
            String path = call.getString("path", "");
            String content = call.getString("content", "");
            if (path == null || path.isEmpty()) throw new IOException("缺少文件路径");
            File file = resolveInside(path);
            File parent = file.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            FileOutputStream out = new FileOutputStream(file);
            out.write((content == null ? "" : content).getBytes("UTF-8"));
            out.close();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("path", toRelative(file));
            ret.put("bytes", file.length());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "写入失败" : e.getMessage());
        }
    }
}
