import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const only = process.argv[2] && /^\d+$/.test(process.argv[2]) ? Number(process.argv[2]) : Infinity;

const md = fs.readFileSync(path.join(config.root, 'data', 'contacts.md'), 'utf8');
const rows = [];
const seen = new Set();
const extra = process.argv[2] && process.argv[2] !== 'all' ? process.argv[2].split(',').map((u) => u.trim()).filter(Boolean) : [];
for (const u of extra) {
  seen.add(u);
  rows.push({ name: new URL(u).hostname.replace(/^www\./, ''), city: '', phone: '', email: '', site: '', telegram: '', source: u });
}
let header = null;
for (const line of md.split('\n')) {
  if (!line.startsWith('|')) {
    const m = line.match(/^- \*\*(.+?)\*\*.*?(https?:\/\/\S+)\s*$/);
    if (m && !seen.has(m[2])) {
      seen.add(m[2]);
      rows.push({ name: m[1].replace(/ \(.*$/, ''), city: '', phone: '', email: '', site: '', telegram: '', source: m[2] });
    }
    continue;
  }
  const cells = line.split('|').map((c) => c.trim());
  if (cells.some((c) => c === 'Компания') && cells.some((c) => c === 'Источник')) {
    header = {};
    cells.forEach((c, i) => {
      if (c) header[c] = i;
    });
    continue;
  }
  if (!header || cells.length < header['Источник'] + 1) continue;
  const source = cells[header['Источник']];
  if (!/^https?:\/\//.test(source) || seen.has(source)) continue;
  seen.add(source);
  rows.push({
    name: cells[header['Компания']] || '',
    city: cells[header['Город']] || '',
    phone: cells[header['Телефон']] || '',
    email: (cells[header['Email']] || '').replace(/^—$/, ''),
    site: cells[header['Сайт']] || '',
    telegram: cells[header['Telegram']] || '',
    source,
  });
}

const get = async (url) => {
  const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'uk,en;q=0.8' }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return null;
  return await res.text();
};

const CONTACT_RE = /(contact|kontakt|контакт|зворот|зв['’]язок|написати|feedback|message|питання)/i;
const CAPTCHA_RE = /(g-recaptcha|recaptcha|hcaptcha|cf-turnstile|smart-captcha|captcha|захист від спаму)/i;

const parseForms = (html, pageUrl) => {
  const forms = [];
  for (const m of html.match(/<form[\s\S]*?<\/form>/gi) || []) {
    const action = (m.match(/action\s*=\s*['"]([^'"]*)['"]/i) || [])[1] || '';
    const method = ((m.match(/method\s*=\s*['"]([^'"]*)['"]/i) || [])[1] || 'get').toLowerCase();
    const fields = [];
    for (const tag of m.match(/<(input|textarea|select)[^>]*>/gi) || []) {
      const name = (tag.match(/name\s*=\s*['"]([^'"]+)['"]/i) || [])[1];
      if (!name) continue;
      const type = ((tag.match(/type\s*=\s*['"]([^'"]+)['"]/i) || [])[1] || (tag.startsWith('<textarea') ? 'textarea' : 'text')).toLowerCase();
      if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'file') continue;
      fields.push({ name, type, required: /required/i.test(tag) });
    }
    const hasMessage = fields.some((f) => f.type === 'textarea' || /mess|text|comment|body|повідом|текст/i.test(f.name));
    const hasEmail = fields.some((f) => f.type === 'email' || /mail/i.test(f.name));
    if (!hasMessage) continue;
    forms.push({ pageUrl, action: action ? new URL(action, pageUrl).href : pageUrl, method, fields, captcha: CAPTCHA_RE.test(m) || CAPTCHA_RE.test(html) });
  }
  return forms;
};

const results = [];
let n = 0;
for (const row of rows) {
  if (n >= only) break;
  n++;
  const out = { name: row.name, site: row.source, forms: [] };
  try {
    const home = await get(row.source);
    if (!home) {
      out.error = 'сайт не відповів';
      results.push(out);
      continue;
    }
    const links = [...new Set([...home.matchAll(/href\s*=\s*['"]([^'"]+)['"]/gi)].map((m) => m[1]))]
      .filter((h) => CONTACT_RE.test(h) && !/^(mailto|tel|#|javascript)/i.test(h))
      .map((h) => new URL(h, row.source).href)
      .filter((u) => u.startsWith('http'))
      .slice(0, 3);
    const pages = [row.source, ...links];
    for (const p of pages) {
      const html = p === row.source ? home : await get(p);
      if (!html) continue;
      out.forms.push(...parseForms(html, p));
      if (out.forms.length) break;
    }
    if (!out.forms.length) out.error = 'форми не знайдено';
  } catch (e) {
    out.error = e.message.slice(0, 60);
  }
  results.push(out);
  await sleep(1500);
}

for (const r of results) {
  const f = r.forms.find((x) => !x.captcha) || r.forms[0];
  if (!f) {
    console.log(`${r.name} | ${r.site} | ${r.error}`);
    continue;
  }
  console.log(
    `${r.name} | ${f.pageUrl} | ${f.method.toUpperCase()} ${f.action} | captcha:${f.captcha ? 'так' : 'ні'} | поля: ${f.fields.map((x) => `${x.name}(${x.type}${x.required ? ',обов’язк' : ''})`).join(', ')}`,
  );
}
