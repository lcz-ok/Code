package com.lczok.code;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.concurrent.atomic.AtomicInteger;

/**
 * 通过 Termux 的 RUN_COMMAND Intent 在手机上执行命令。
 * 需要 Termux 已安装、授予 com.termux.permission.RUN_COMMAND，
 * 并在 Termux 的 ~/.termux/termux.properties 中设置 allow-external-apps=true。
 */
@CapacitorPlugin(
    name = "Termux",
    permissions = {
        @Permission(alias = "runCommand", strings = { TermuxPlugin.RUN_COMMAND_PERMISSION })
    }
)
public class TermuxPlugin extends Plugin {

    public static final String TERMUX_PACKAGE = "com.termux";
    public static final String RUN_COMMAND_PERMISSION = "com.termux.permission.RUN_COMMAND";
    public static final String RUN_COMMAND_SERVICE = "com.termux.app.RunCommandService";
    public static final String ACTION_RUN_COMMAND = "com.termux.RUN_COMMAND";
    public static final String TERMUX_BASH = "/data/data/com.termux/files/usr/bin/bash";

    private static final AtomicInteger REQUEST_CODES = new AtomicInteger(1000);
    private static TermuxPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    private boolean isTermuxInstalled() {
        try {
            getContext().getPackageManager().getPackageInfo(TERMUX_PACKAGE, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    private boolean hasRunCommandPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return getContext().checkSelfPermission(RUN_COMMAND_PERMISSION) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("installed", isTermuxInstalled());
        ret.put("permission", hasRunCommandPermission());
        ret.put("platform", "android");
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (!isTermuxInstalled()) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("reason", "not-installed");
            call.resolve(ret);
            return;
        }
        if (hasRunCommandPermission()) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("runCommand", call, "onPermissionResult");
    }

    @PermissionCallback
    private void onPermissionResult(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", hasRunCommandPermission());
        call.resolve(ret);
    }

    @PluginMethod
    public void runCommand(PluginCall call) {
        if (!isTermuxInstalled()) {
            call.reject("未安装 Termux");
            return;
        }
        String command = call.getString("command", "");
        String cwd = call.getString("cwd", "~/code-workspace");
        String runId = call.getString("id", "");
        if (command == null || command.trim().isEmpty()) {
            call.reject("命令不能为空");
            return;
        }
        if (runId == null || runId.isEmpty()) {
            runId = "run_" + System.currentTimeMillis();
        }

        Intent resultIntent = new Intent(getContext(), TermuxResultService.class);
        resultIntent.putExtra(TermuxResultService.EXTRA_RUN_ID, runId);

        int flags = PendingIntent.FLAG_ONE_SHOT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getService(
            getContext(), REQUEST_CODES.incrementAndGet(), resultIntent, flags);

        Intent intent = new Intent();
        intent.setClassName(TERMUX_PACKAGE, RUN_COMMAND_SERVICE);
        intent.setAction(ACTION_RUN_COMMAND);
        intent.putExtra("com.termux.RUN_COMMAND_PATH", TERMUX_BASH);
        intent.putExtra("com.termux.RUN_COMMAND_ARGUMENTS", new String[] { "-lc", command });
        intent.putExtra("com.termux.RUN_COMMAND_WORKDIR", cwd == null || cwd.isEmpty() ? "~/code-workspace" : cwd);
        intent.putExtra("com.termux.RUN_COMMAND_BACKGROUND", true);
        intent.putExtra("com.termux.RUN_COMMAND_PENDING_INTENT", pendingIntent);
        intent.putExtra("com.termux.RUN_COMMAND_COMMAND_LABEL", "Code AI");

        try {
            getContext().startService(intent);
            JSObject ret = new JSObject();
            ret.put("id", runId);
            ret.put("started", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("启动 Termux 失败：" + e.getMessage());
        }
    }

    /** 由 TermuxResultService 调用，把结果推送给 JS 层。 */
    static void deliverResult(String runId, String stdout, String stderr,
                              Integer exitCode, Integer err, String errmsg) {
        TermuxPlugin plugin = instance;
        if (plugin == null) return;
        final JSObject data = new JSObject();
        data.put("id", runId == null ? "" : runId);
        data.put("stdout", stdout == null ? "" : stdout);
        data.put("stderr", stderr == null ? "" : stderr);

        boolean failed = (errmsg != null && !errmsg.isEmpty());
        if (failed) {
            data.put("type", "error");
            data.put("message", errmsg);
            data.put("code", exitCode == null ? -1 : exitCode);
        } else {
            data.put("type", "exit");
            data.put("code", exitCode == null ? -1 : exitCode);
        }

        try {
            if (plugin.getActivity() != null) {
                plugin.getActivity().runOnUiThread(() -> plugin.notifyListeners("termuxEvent", data));
            } else {
                plugin.notifyListeners("termuxEvent", data);
            }
        } catch (Exception ignored) {
            // 应用进程已结束时结果会丢失
        }
    }

    @PluginMethod
    public void openTermux(PluginCall call) {
        Intent intent = getContext().getPackageManager().getLaunchIntentForPackage(TERMUX_PACKAGE);
        if (intent == null) {
            call.reject("未安装 Termux");
            return;
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty()) {
            call.reject("缺少链接");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }
}
