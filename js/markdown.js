import { escapeHtml } from './util.js';

function extractCodeBlocks(md) {
  const blocks = [];
  let out = '';
  let i = 0;
  while (i < md.length) {
    const start = md.indexOf('```', i);
    if (start === -1) { out += md.slice(i); break; }
    out += md.slice(i, start);
    let j = start + 3;
    const nl = md.indexOf('\n', j);
    let lang = '';
    let codeStart;
    if (nl === -1) {
      lang = md.slice(j);
      codeStart = md.length;
    } else {
      lang = md.slice(j, nl);
      codeStart = nl + 1;
    }
    const end = md.indexOf('```', codeStart);
    const code = end === -1 ? md.slice(codeStart) : md.slice(codeStart, end);
    blocks.push({ lang: (lang || '').trim().toLowerCase() || 'text', code: code.replace(/\n$/, '') });
    out += `\u0000CB${blocks.length - 1}\u0000`;
    if (end === -1) break;
    i = end + 3;
    if (md[i] === '\n') i++;
  }
  return { text: out, blocks };
}

function codeBlockHtml({ lang, code }) {
  return `<div class="codeblock"><div class="cb-head"><span class="cb-lang">${escapeHtml(lang)}</span><button class="cb-copy" type="button">复制</button></div><pre><code>${escapeHtml(code)}</code></pre></div>`;
}

function inline(s) {
  return s
    .replace(/`([^`\n]+)`/g, '<code class="inline">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

export function renderMarkdown(markdown = '') {
  const { text, blocks } = extractCodeBlocks(String(markdown));
  const escaped = escapeHtml(text);
  const lines = escaped.split('\n');
  const html = [];
  let para = [];
  let listType = null;
  let quote = [];

  const flushPara = () => {
    if (para.length) { html.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; }
  };
  const flushList = () => {
    if (listType) { html.push(`</${listType}>`); listType = null; }
  };
  const flushQuote = () => {
    if (quote.length) { html.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`); quote = []; }
  };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); };

  for (const line of lines) {
    if (/^\s*$/.test(line)) { flushAll(); continue; }

    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flushAll(); const lvl = h[1].length; html.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`); continue; }

    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { flushAll(); html.push('<hr>'); continue; }

    const q = line.match(/^\s*&gt;\s?(.*)$/);
    if (q) { flushPara(); flushList(); quote.push(q[1]); continue; }

    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) {
      flushPara(); flushQuote();
      if (listType !== 'ul') { flushList(); html.push('<ul>'); listType = 'ul'; }
      html.push(`<li>${inline(ul[1])}</li>`);
      continue;
    }

    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ol) {
      flushPara(); flushQuote();
      if (listType !== 'ol') { flushList(); html.push('<ol>'); listType = 'ol'; }
      html.push(`<li>${inline(ol[1])}</li>`);
      continue;
    }

    const cb = line.match(/^\u0000CB(\d+)\u0000$/);
    if (cb) { flushAll(); html.push(codeBlockHtml(blocks[Number(cb[1])])); continue; }

    flushList(); flushQuote();
    para.push(line);
  }
  flushAll();

  return html.join('\n').replace(/\u0000CB(\d+)\u0000/g, (_, n) => codeBlockHtml(blocks[Number(n)]));
}
