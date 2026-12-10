import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { templates } from '../src/templates/index.js';
import { articles } from '../site/articles.mjs';

const API = 'https://api.telegra.ph';
const STATE = path.join(config.root, 'promo', 'telegraph.json');
const OUT = path.join(config.root, 'promo', 'telegraph.md');
const botUrl = `https://t.me/${config.botUsername}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { main: null, articles: {} };
const save = () => fs.writeFileSync(STATE, `${JSON.stringify(state, null, 2)}\n`);

async function call(method, params) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`${API}/${method}`, { method: 'POST', body: new URLSearchParams(params) });
    const data = await res.json();
    if (data.ok) return data.result;
    const wait = /^FLOOD_WAIT_(\d+)$/.exec(data.error || '');
    if (!wait) throw new Error(`${method}: ${data.error}`);
    console.log(`  лимит, пауза ${wait[1]} с`);
    await sleep((Number(wait[1]) + 1) * 1000);
  }
  throw new Error(`${method}: лимит не снят`);
}

async function ensureAccount() {
  if (config.telegraphToken) return { access_token: config.telegraphToken };
  const acc = await call('createAccount', { short_name: config.brand.slice(0, 32), author_name: config.brand, author_url: botUrl });
  fs.appendFileSync(path.join(config.root, '.env'), `\nTELEGRAPH_TOKEN=${acc.access_token}\nTELEGRAPH_AUTH_URL=${acc.auth_url}\n`);
  return acc;
}

function toNodes(blocks) {
  const nodes = [];
  let list = [];
  const flush = () => {
    if (list.length) {
      nodes.push({ tag: 'ul', children: list.map((t) => ({ tag: 'li', children: [t] })) });
      list = [];
    }
  };
  for (const b of blocks) {
    if (b.startsWith('## ')) {
      flush();
      nodes.push({ tag: 'h3', children: [b.slice(3)] });
    } else if (b.startsWith('- ')) {
      list.push(b.slice(2));
    } else {
      flush();
      nodes.push({ tag: 'p', children: [b] });
    }
  }
  flush();
  return nodes;
}

const link = (href, text) => ({ tag: 'a', attrs: { href }, children: [text] });

async function publish(account, title, nodes) {
  const page = await call('createPage', {
    access_token: account.access_token,
    title,
    author_name: config.brand,
    author_url: botUrl,
    content: JSON.stringify(nodes),
    return_content: 'false',
  });
  await sleep(3000);
  return page.url;
}

const account = await ensureAccount();

for (const a of articles) {
  if (state.articles[a.slug]) continue;
  const doc = templates.find((t) => t.id === a.doc);
  const nodes = [
    { tag: 'p', children: [{ tag: 'em', children: [a.description] }] },
    ...toNodes(a.blocks),
    { tag: 'h3', children: ['Нужен документ?'] },
    {
      tag: 'p',
      children: [
        `Соберите «${doc.title}» за 2 минуты в Telegram-боте: PDF и DOCX сразу в чат. `,
        link(`${botUrl}?start=doc_${doc.id}`, `@${config.botUsername}`),
        '.',
      ],
    },
    { tag: 'p', children: [{ tag: 'em', children: ['Материал носит справочный характер и не является юридической консультацией.'] }] },
  ];
  state.articles[a.slug] = await publish(account, a.title, nodes);
  save();
  console.log(`✓ ${state.articles[a.slug]}`);
}

if (!state.main) {
  const mainNodes = [
    { tag: 'p', children: [`${config.brand} собирает готовые юридические документы прямо в Telegram: ответили на вопросы — получили PDF для печати и DOCX для правки. Два документа бесплатно.`] },
    { tag: 'h3', children: ['Документы'] },
    { tag: 'ul', children: templates.map((t) => ({ tag: 'li', children: [link(`${botUrl}?start=doc_${t.id}`, t.title)] })) },
    { tag: 'h3', children: ['Статьи'] },
    { tag: 'ul', children: articles.map((a) => ({ tag: 'li', children: [link(state.articles[a.slug], a.title)] })) },
    { tag: 'p', children: [link(botUrl, 'Открыть бота')] },
    { tag: 'p', children: [{ tag: 'em', children: ['Шаблоны документов носят информационный характер и не являются юридической консультацией.'] }] },
  ];
  state.main = await publish(account, `${config.brand} — документы за 2 минуты в Telegram`, mainNodes);
  save();
  console.log(`✓ главная: ${state.main}`);
}

const md = ['# Telegraph', '', `Главная страница: ${state.main}`, '', ...articles.map((a) => `- [${a.title}](${state.articles[a.slug]})`), ''].join('\n');
fs.writeFileSync(OUT, md);
console.log(`Опубликовано статей: ${Object.keys(state.articles).length} из ${articles.length}`);
console.log(`Ссылки: ${OUT}`);
