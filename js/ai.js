function normalizeBase(baseUrl) {
  return String(baseUrl || '').trim().replace(/\/+$/, '');
}

/**
 * Android WebView 会执行浏览器的 CORS 预检，而部分服务（如智谱）的预检不返回
 * 跨域头，导致请求被拦截。开启 CapacitorHttp 后 POST 走原生请求，可绕过 CORS，
 * 但原生请求不支持流式读取，因此移动端改用一次性 JSON 返回。
 */
function isNativeRuntime() {
  const cap = typeof window !== 'undefined' ? window.Capacitor : null;
  return !!cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform();
}

export function estimateTokens(text) {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of String(text)) {
    if (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch)) cjk++;
    else other++;
  }
  return Math.ceil(cjk + other / 3.6);
}

export function estimateMessageTokens(messages) {
  return messages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);
}

export function buildMessages(history, systemPrompt) {
  const msgs = [];
  const sys = String(systemPrompt || '').trim();
  if (sys) msgs.push({ role: 'system', content: sys });
  const recent = history.filter(m => m.role === 'user' || m.role === 'assistant').slice(-24);
  for (const m of recent) {
    if (!m.content) continue;
    msgs.push({ role: m.role, content: m.content });
  }
  return msgs;
}

function friendlyNetworkError(err) {
  if (err && err.name === 'AbortError') return err;
  return new Error('请求失败：可能是网络异常，或该 API 未允许浏览器跨域访问（CORS）。可在管理员设置中改用支持 CORS 的代理地址。');
}

/**
 * 流式调用 OpenAI 兼容的 Chat Completions 接口。
 * @returns {Promise<{text: string, usage: object}>}
 */
export async function chatStream({ config, messages, onDelta, signal }) {
  const base = normalizeBase(config.baseUrl);
  if (!base) throw new Error('尚未配置 API 地址，请联系管理员。');
  if (!config.apiKey) throw new Error('尚未配置 API Key，请联系管理员。');
  if (!config.model) throw new Error('尚未配置模型名称，请联系管理员。');

  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: Number(config.temperature ?? 0.3),
        max_tokens: Number(config.maxTokens || 4096),
        ...(isNativeRuntime()
          ? { stream: false }
          : { stream: true, stream_options: { include_usage: true } }),
      }),
      signal,
    });
  } catch (e) {
    throw friendlyNetworkError(e);
  }

  if (!res.ok) {
    let detail = '';
    try {
      const raw = await res.text();
      try {
        const j = JSON.parse(raw);
        detail = j?.error?.message || j?.message || raw;
      } catch { detail = raw; }
    } catch { /* ignore */ }
    const err = new Error(`API 返回 ${res.status}${detail ? '：' + String(detail).slice(0, 300) : ''}`);
    err.status = res.status;
    throw err;
  }

  let full = '';
  let usage = null;

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = await res.json();
    const msg = data?.choices?.[0]?.message?.content || '';
    if (msg) { full = msg; onDelta?.(msg, full); }
    if (data?.usage) usage = data.usage;
  } else if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          let json;
          try { json = JSON.parse(payload); } catch { continue; }
          if (json.usage) usage = json.usage;
          const choice = json.choices?.[0];
          const delta = choice?.delta?.content;
          if (typeof delta === 'string' && delta) {
            full += delta;
            onDelta?.(delta, full);
          } else if (!delta && choice?.message?.content && !full) {
            full = choice.message.content;
            onDelta?.(full, full);
          }
          if (choice?.finish_reason === 'error' && json.error) {
            throw new Error(json.error.message || '模型返回错误');
          }
        }
      }
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      if (e instanceof Error && e.message && !e.message.includes('fetch')) throw e;
      throw friendlyNetworkError(e);
    }
  }

  if (!usage) {
    const promptTokens = estimateMessageTokens(messages);
    const completionTokens = estimateTokens(full);
    usage = {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      estimated: true,
    };
  }
  const total = Number(usage.total_tokens) || (Number(usage.prompt_tokens || 0) + Number(usage.completion_tokens || 0));
  usage.total_tokens = total;

  return { text: full, usage };
}

/**
 * 流式调用支持工具（function calling）的 Chat Completions 接口。
 * 返回 { text, toolCalls: [{ id, name, args }], usage }。
 */
export async function chatWithTools({ config, messages, tools, onDelta, signal }) {
  const base = normalizeBase(config.baseUrl);
  if (!base) throw new Error('尚未配置 API 地址，请联系管理员。');
  if (!config.apiKey) throw new Error('尚未配置 API Key，请联系管理员。');
  if (!config.model) throw new Error('尚未配置模型名称，请联系管理员。');

  const body = {
    model: config.model,
    messages,
    temperature: Number(config.temperature ?? 0.3),
    max_tokens: Number(config.maxTokens || 4096),
    ...(isNativeRuntime()
      ? { stream: false }
      : { stream: true, stream_options: { include_usage: true } }),
  };
  if (Array.isArray(tools) && tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }

  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    throw friendlyNetworkError(e);
  }

  if (!res.ok) {
    let detail = '';
    try {
      const raw = await res.text();
      try {
        const j = JSON.parse(raw);
        detail = j?.error?.message || j?.message || raw;
      } catch { detail = raw; }
    } catch { /* ignore */ }
    const err = new Error(`API 返回 ${res.status}${detail ? '：' + String(detail).slice(0, 300) : ''}`);
    err.status = res.status;
    throw err;
  }

  let full = '';
  let usage = null;
  const calls = new Map();

  const mergeCall = (index, tc) => {
    const idx = Number.isInteger(tc?.index) ? tc.index : index;
    const cur = calls.get(idx) || { id: '', name: '', arguments: '' };
    if (tc?.id) cur.id = tc.id;
    if (tc?.function?.name) cur.name += tc.function.name;
    if (tc?.function?.arguments) cur.arguments += tc.function.arguments;
    calls.set(idx, cur);
  };

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = await res.json();
    const msg = data?.choices?.[0]?.message || {};
    if (msg.content) {
      full = msg.content;
      onDelta?.(full, full);
    }
    (msg.tool_calls || []).forEach((tc, i) => mergeCall(i, tc));
    if (data?.usage) usage = data.usage;
  } else if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          let json;
          try { json = JSON.parse(payload); } catch { continue; }
          if (json.usage) usage = json.usage;
          const choice = json.choices?.[0];
          const delta = choice?.delta;
          if (typeof delta?.content === 'string' && delta.content) {
            full += delta.content;
            onDelta?.(delta.content, full);
          }
          if (Array.isArray(delta?.tool_calls)) {
            delta.tool_calls.forEach((tc) => mergeCall(Array.from(calls.keys()).length, tc));
          }
          if (choice?.finish_reason === 'error' && json.error) {
            throw new Error(json.error.message || '模型返回错误');
          }
        }
      }
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      if (e instanceof Error && e.message && !e.message.includes('fetch')) throw e;
      throw friendlyNetworkError(e);
    }
  }

  const toolCalls = Array.from(calls.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([index, call]) => {
      let args = {};
      try {
        args = call.arguments ? JSON.parse(call.arguments) : {};
      } catch { args = {}; }
      return { id: call.id || `call_${index}`, name: call.name, args };
    })
    .filter(call => call.name);

  if (!usage) {
    const promptTokens = estimateMessageTokens(messages);
    const completionTokens = estimateTokens(full);
    usage = {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      estimated: true,
    };
  }
  usage.total_tokens = Number(usage.total_tokens) ||
    (Number(usage.prompt_tokens || 0) + Number(usage.completion_tokens || 0));

  return { text: full, toolCalls, usage };
}

/**
 * 测试模型连通性。优先请求 /models，失败则发起一次极小的对话请求。
 */
export async function testModel(config) {
  const base = normalizeBase(config.baseUrl);
  if (!base) throw new Error('请填写 API 地址');
  if (!config.apiKey) throw new Error('请填写 API Key');

  try {
    const res = await fetch(`${base}/models`, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const models = Array.isArray(data?.data) ? data.data.map(m => m.id).filter(Boolean) : [];
      return { ok: true, models, via: 'models' };
    }
  } catch { /* fallback below */ }

  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 8,
        stream: false,
      }),
    });
  } catch {
    throw new Error('连接失败：请检查网络、API 地址，以及该接口是否允许浏览器跨域（CORS）。');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`连接失败（${res.status}）：${text.slice(0, 200)}`);
  }
  return { ok: true, models: [], via: 'chat' };
}
