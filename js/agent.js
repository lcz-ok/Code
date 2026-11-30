import { chatWithTools } from './ai.js';
import { createLocalTerminalApi, localTerminalAvailable } from './localterm.js';
import { createTermuxApi, termuxAvailable } from './termux.js';
import { escapeHtml } from './util.js';

const MAX_STEPS = 16;
const MAX_TOOL_OUTPUT = 20000;

const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: '列出工作区某个目录下的文件与子目录。用于了解项目结构。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '相对工作区根目录的目录路径，默认为 .' },
          depth: { type: 'number', description: '递归深度，1-4，默认 2' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '读取工作区内某个文本文件的内容。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '相对工作区根目录的文件路径' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: '把完整内容写入工作区内的文件（不存在则创建，目录会自动创建）。会覆盖原文件。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '相对工作区根目录的文件路径' },
          content: { type: 'string', description: '要写入的完整文件内容' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: '在工作区内执行 shell 命令，例如安装依赖、构建、运行测试或打包。命令在工作区根目录执行。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的命令，Windows 使用 cmd 语法' },
          cwd: { type: 'string', description: '相对工作区根目录的工作目录，默认根目录' },
        },
        required: ['command'],
      },
    },
  },
];

function buildSystemPrompt(workspace, basePrompt, engine) {
  let env;
  if (engine === 'termux') {
    env = `你运行在 Android 手机上，命令通过 Termux 提供的 Linux 环境执行（bash 语法）。可以用 pkg install 安装软件包，工作区是 Termux 内的 ${workspace}。`;
  } else if (engine === 'builtin') {
    env = `你运行在 Android 手机上，命令通过应用内置终端执行（Android 自带的 /system/bin/sh 与 toybox 工具）。可以使用 ls、cat、mkdir、cp、mv、rm、grep、sed、find、tar 等常用命令，但没有包管理器，不能安装 node/npm/gradle，也无法编译 APK；不要尝试 apt/pkg install。工作区是 ${workspace}。`;
  } else {
    env = '你运行在 Windows 桌面应用中，命令使用 cmd 语法执行。';
  }

  return `${String(basePrompt || '').trim()}

你具备「AI 编程」代理能力，可以真实读写文件并执行命令。${env}
当前工作区根目录：${workspace}

可用工具：
- list_files：查看目录结构
- read_file：读取文件
- write_file：写入完整文件内容
- run_command：执行 shell 命令（安装依赖、构建、测试、打包）

工作方式：
1. 先用 list_files 了解项目，再 read_file 读取关键文件，不要凭空猜测项目内容。
2. 修改或新建文件时调用 write_file，必须提供完整文件内容，不要只写片段或省略号。
3. 安装依赖、构建、测试、打包时调用 run_command；不要使用交互式命令。
4. 每次调用工具前，用一句简短中文说明你准备做什么。
5. 任务完成后，用简体中文总结：改了哪些文件、如何运行、如何打包。不要编造未实际执行的结果。
6. 你只能访问工作区目录内的文件；越界操作会被系统拒绝。
${engine === 'termux' || engine === 'builtin' ? '7. 手机端工具链有限，打包 APK 可能无法完成；失败时如实说明原因，不要假装成功。' : ''}`.trim();
}

function summarize(name, args = {}) {
  switch (name) {
    case 'list_files':
      return `查看目录 ${args.path || '.'}`;
    case 'read_file':
      return `读取 ${args.path || ''}`;
    case 'write_file':
      return `写入 ${args.path || ''}`;
    case 'run_command':
      return `执行 ${args.command || ''}`;
    default:
      return name;
  }
}

function previewContent(content) {
  const text = String(content ?? '');
  const head = text.length > 1500 ? text.slice(0, 1500) + '\n…（已省略）' : text;
  return `共 ${text.length} 字符\n\n${head}`;
}

function getAgentApi() {
  if (typeof window === 'undefined') return null;
  if (window.codeAPI?.isDesktop) return window.codeAPI;
  if (localTerminalAvailable()) return createLocalTerminalApi();
  if (termuxAvailable()) return createTermuxApi();
  return null;
}

export function agentAvailable() {
  return !!getAgentApi();
}

export function agentConfirm({ title, detail, okText = '确认', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    const root = document.getElementById('overlay-root') || document.body;
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `
      <div class="modal" style="width:min(640px,100%);max-height:none">
        <div class="modal-body">
          <h3 style="margin:0 0 10px;font-size:16px">${escapeHtml(title)}</h3>
          <pre class="agent-confirm-pre">${escapeHtml(detail)}</pre>
          <div class="form-actions" style="justify-content:flex-end">
            <button class="btn" data-no type="button">${escapeHtml(cancelText)}</button>
            <button class="btn ${danger ? 'danger' : 'primary'}" data-yes type="button">${escapeHtml(okText)}</button>
          </div>
        </div>
      </div>`;
    const done = (value) => { wrap.remove(); resolve(value); };
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap) done(false);
      if (e.target.closest('[data-no]')) done(false);
      if (e.target.closest('[data-yes]')) done(true);
    });
    root.appendChild(wrap);
  });
}

function runCommand(ctx, command, cwd) {
  const { api, signal } = ctx;
  return new Promise((resolve, reject) => {
    const runId = crypto.randomUUID();
    let settled = false;
    let unsubscribe = () => {};
    let output = '';

    const finish = (fn) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      if (signal) signal.removeEventListener('abort', onAbort);
      fn();
    };

    const onAbort = () => {
      api.killCommand(runId).catch(() => {});
      finish(() => reject(Object.assign(new Error('已中止'), { name: 'AbortError' })));
    };

    unsubscribe = api.onCommandEvent((event) => {
      if (!event || event.id !== runId) return;
      if (event.type === 'stdout' || event.type === 'stderr') {
        const chunk = event.data || '';
        output += chunk;
        if (output.length > MAX_TOOL_OUTPUT) output = output.slice(-MAX_TOOL_OUTPUT);
        ctx.onOutput?.(chunk);
      } else if (event.type === 'exit') {
        const code = event.code;
        finish(() => resolve(
          `命令退出码：${code}\n\n输出：\n${output || '(无输出)'}`
        ));
      }
    });

    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort);

    api.runCommand(command, cwd || '', runId).catch((err) => finish(() => reject(err)));
  });
}

async function execTool(call, ctx) {
  const name = call.name;
  const args = call.args || {};

  if (name === 'list_files') {
    const res = await ctx.api.listFiles(args.path || '.', args.depth || 2);
    if (!res?.entries?.length) return `目录 ${res?.path || args.path || '.'} 为空。`;
    const lines = res.entries.map((entry) => {
      if (entry.type === 'dir') return entry.path + (entry.skipped ? '（已跳过）' : '');
      const size = Number(entry.size) || 0;
      return `${entry.path} (${size} B)`;
    });
    return `工作区：${res.root}\n目录：${res.path}\n\n${lines.join('\n')}${res.truncated ? '\n…（列表已截断）' : ''}`;
  }

  if (name === 'read_file') {
    if (!args.path) return '缺少文件路径。';
    const res = await ctx.api.readFile(args.path);
    return res.content + (res.truncated ? '\n\n…（文件过长，已截断）' : '');
  }

  if (name === 'write_file') {
    if (!args.path) return '缺少文件路径。';
    const ok = await ctx.requestConfirm({
      title: 'AI 请求写入文件',
      detail: `路径：${args.path}\n\n${previewContent(args.content)}`,
      okText: '允许写入',
    });
    if (!ok) return '用户拒绝写入该文件，请换一种方案或询问用户。';
    const res = await ctx.api.writeFile(args.path, args.content ?? '');
    return `已写入 ${res.path}（${res.bytes} 字节）`;
  }

  if (name === 'run_command') {
    if (!args.command) return '缺少命令。';
    const ok = await ctx.requestConfirm({
      title: 'AI 请求执行命令',
      detail: `$ ${args.command}\n\n工作目录：${args.cwd || '.'}`,
      okText: '允许执行',
      danger: true,
    });
    if (!ok) return '用户拒绝执行该命令，请换一种方案或询问用户。';
    return runCommand(ctx, args.command, args.cwd);
  }

  return `未知工具：${name}`;
}

/**
 * 运行本地编程代理：模型反复调用工具，直到给出最终答复。
 * @returns {Promise<{text: string, usage: object, steps: number}>}
 */
export async function runAgent({ model, history, workspace, signal, onText, onTool, requestConfirm }) {
  const api = getAgentApi();
  if (!api) throw new Error('当前环境不支持本地编程代理。');
  if (!workspace) throw new Error('请先选择工作区');

  const engine = api.engine || (api.isDesktop ? 'desktop' : 'termux');
  const messages = [
    { role: 'system', content: buildSystemPrompt(workspace, model.systemPrompt, engine) },
    ...history,
  ];
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  let answer = '';

  for (let step = 0; step < MAX_STEPS; step++) {
    const before = answer;
    const res = await chatWithTools({
      config: model,
      messages,
      tools: TOOL_DEFS,
      signal,
      onDelta: (_delta, full) => {
        onText?.(before ? `${before}\n\n${full}` : full);
      },
    });

    usage.prompt_tokens += Number(res.usage?.prompt_tokens) || 0;
    usage.completion_tokens += Number(res.usage?.completion_tokens) || 0;
    usage.total_tokens += Number(res.usage?.total_tokens) || 0;

    const text = String(res.text || '').trim();
    if (text) answer = answer ? `${answer}\n\n${text}` : text;

    if (!res.toolCalls.length) {
      return {
        text: answer || '（任务已执行完毕，模型没有返回文字总结）',
        usage,
        steps: step + 1,
      };
    }

    messages.push({
      role: 'assistant',
      content: res.text || '',
      tool_calls: res.toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.args || {}) },
      })),
    });

    for (const call of res.toolCalls) {
      const entry = {
        name: call.name,
        label: summarize(call.name, call.args),
        status: 'running',
        output: '',
      };
      onTool?.(entry);
      let result;
      try {
        result = await execTool(call, {
          api,
          signal,
          requestConfirm,
          onOutput: (chunk) => {
            entry.output = (entry.output + chunk).slice(-4000);
            onTool?.(entry);
          },
        });
        entry.status = 'done';
        if (!entry.output) entry.output = String(result || '').slice(-4000);
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        entry.status = 'error';
        entry.output = String(err?.message || err);
        result = `工具执行失败：${entry.output}`;
      }
      onTool?.(entry);
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: String(result || '').slice(0, MAX_TOOL_OUTPUT),
      });
    }
  }

  return {
    text: answer || '已达到最大执行步数，任务可能尚未完成。请继续发送指令让我接着做。',
    usage,
    steps: MAX_STEPS,
  };
}
