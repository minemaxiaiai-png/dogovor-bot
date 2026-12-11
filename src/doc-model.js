import { escapeHtml } from './format.js';

const esc = escapeHtml;

export function toPlainText(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.t === 'h') out.push(b.text.toUpperCase());
    else if (b.t === 'p') out.push(b.text);
    else if (b.t === 'ul') out.push(b.items.map((i) => `— ${i}`).join('\n'));
    else if (b.t === 'row') out.push(`${b.left}${' '.repeat(Math.max(2, 58 - b.left.length))}${b.right}`);
    else if (b.t === 'table') out.push(b.rows.map((r) => r.join(' | ')).join('\n'));
    else if (b.t === 'sign') out.push(b.parties.map((p) => `${p.role}: ______________ / ${p.name} /`).join('\n\n'));
    else if (b.t === 'pb') out.push('');
  }
  return out.join('\n\n');
}

export function toTelegram(blocks, limit = 900) {
  const parts = [];
  for (const b of blocks) {
    if (b.t === 'h') parts.push(`<b>${esc(b.text.toUpperCase())}</b>`);
    else if (b.t === 'p') parts.push(esc(b.text));
    else if (b.t === 'ul') parts.push(b.items.map((i) => `— ${esc(i)}`).join('\n'));
    else if (b.t === 'row') parts.push(`${esc(b.left)}   ${esc(b.right)}`);
    else if (b.t === 'table') parts.push(b.rows.map((r) => r.map(esc).join(' | ')).join('\n'));
    else if (b.t === 'sign') parts.push(b.parties.map((p) => `${esc(p.role)}: ______ / ${esc(p.name)} /`).join('\n'));
  }
  let text = parts.join('\n\n');
  if (text.length > limit) text = text.slice(0, limit).replace(/\s+\S*$/, '') + '…';
  return text;
}

export function toHtml(blocks) {
  return blocks
    .map((b) => {
      if (b.t === 'h') return `<h2 class="doc-h">${esc(b.text)}</h2>`;
      if (b.t === 'p') {
        const cls = ['doc-p', b.center ? 'center' : '', b.right ? 'right' : '', b.bold ? 'bold' : ''].filter(Boolean).join(' ');
        return `<p class="${cls}">${esc(b.text)}</p>`;
      }
      if (b.t === 'ul') return `<ul class="doc-ul">${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
      if (b.t === 'row') return `<div class="doc-row"><span>${esc(b.left)}</span><span>${esc(b.right)}</span></div>`;
      if (b.t === 'table') return `<table class="doc-table">${b.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
      if (b.t === 'sign') {
        return `<div class="doc-sign">${b.parties.map((p) => `<div><div class="role">${esc(p.role)}</div><div>_____________</div><div>/ ${esc(p.name)} /</div></div>`).join('')}</div>`;
      }
      if (b.t === 'pb') return '<hr class="doc-pb">';
      return '';
    })
    .join('\n');
}
