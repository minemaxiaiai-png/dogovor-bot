import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { templates, templatesUa } from '../src/templates/index.js';
import { articles } from '../site/articles.mjs';
import { articlesUa } from '../site/articles-ua.mjs';

const isUa = process.argv[2] === 'ua';
const list = isUa ? templatesUa : templates;
const arts = isUa ? articlesUa : articles;
const STATE = path.join(config.root, 'promo', isUa ? 'telegraph-ua.json' : 'telegraph.json');
const OUT = path.join(config.root, 'promo', isUa ? 'telegraph-ua.md' : 'telegraph.md');
const API = 'https://api.telegra.ph';
const botUrl = `https://t.me/${config.botUsername}`;
const n = config.freeDocs;
const freeText = isUa
  ? n === 1
    ? 'Перший документ безкоштовно.'
    : `Перші ${n} документи безкоштовно.`
  : n === 1
    ? 'Первый документ бесплатно.'
    : `Первые ${n} документа бесплатно.`;
const T = isUa
  ? {
      need: 'Потрібен документ?',
      needText: (title) => `Зберіть «${title}» за 2 хвилини в Telegram-боті: PDF і DOCX одразу в чат. `,
      note: 'Матеріал має довідковий характер і не є юридичною консультацією.',
      mainText: (brand) => `${brand} збирає готові юридичні документи за правом України прямо в Telegram: відповіли на запитання — отримали PDF для друку та DOCX для правки. ${freeText}`,
      docs: 'Документи',
      articles: 'Статті',
      openBot: 'Відкрити бота',
      siteLine: 'Сайт із прикладами документів: ',
      footer: 'Шаблони документів мають інформаційний характер і не є юридичною консультацією.',
      mainTitle: (brand) => `${brand} — документи за правом України за 2 хвилини в Telegram`,
    }
  : {
      need: 'Нужен документ?',
      needText: (title) => `Соберите «${title}» за 2 минуты в Telegram-боте: PDF и DOCX сразу в чат. `,
      note: 'Материал носит справочный характер и не является юридической консультацией.',
      mainText: (brand) => `${brand} собирает готовые юридические документы прямо в Telegram: ответили на вопросы — получили PDF для печати и DOCX для правки. ${freeText}`,
      docs: 'Документы',
      articles: 'Статьи',
      openBot: 'Открыть бота',
      siteLine: 'Сайт с примерами документов: ',
      footer: 'Шаблоны документов носят информационный характер и не являются юридической консультацией.',
      mainTitle: (brand) => `${brand} — документы за 2 минуты в Telegram`,
    };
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
  let listItems = [];
  const flush = () => {
    if (listItems.length) {
      nodes.push({ tag: 'ul', children: listItems.map((t) => ({ tag: 'li', children: [t] })) });
      listItems = [];
    }
  };
  for (const b of blocks) {
    if (b.startsWith('## ')) {
      flush();
      nodes.push({ tag: 'h3', children: [b.slice(3)] });
    } else if (b.startsWith('- ')) {
      listItems.push(b.slice(2));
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

for (const a of arts) {
  if (state.articles[a.slug]) continue;
  const doc = list.find((t) => t.id === a.doc);
  const nodes = [
    { tag: 'p', children: [{ tag: 'em', children: [a.description] }] },
    ...toNodes(a.blocks),
    { tag: 'h3', children: [T.need] },
    { tag: 'p', children: [T.needText(doc.title), link(`${botUrl}?start=doc_${doc.id}`, `@${config.botUsername}`), '.'] },
    { tag: 'p', children: [{ tag: 'em', children: [T.note] }] },
  ];
  state.articles[a.slug] = await publish(account, a.title, nodes);
  save();
  console.log(`✓ ${state.articles[a.slug]}`);
}

if (!state.main) {
  const mainNodes = [
    { tag: 'p', children: [T.mainText(config.brand)] },
    { tag: 'h3', children: [T.docs] },
    { tag: 'ul', children: list.map((t) => ({ tag: 'li', children: [link(`${botUrl}?start=doc_${t.id}`, t.title)] })) },
    { tag: 'h3', children: [T.articles] },
    { tag: 'ul', children: arts.map((a) => ({ tag: 'li', children: [link(state.articles[a.slug], a.title)] })) },
    { tag: 'p', children: [T.siteLine, link(`${config.siteUrl}/`, config.siteUrl.replace('https://', '')), '.'] },
    { tag: 'p', children: [link(botUrl, T.openBot)] },
    { tag: 'p', children: [{ tag: 'em', children: [T.footer] }] },
  ];
  state.main = await publish(account, T.mainTitle(config.brand), mainNodes);
  save();
  console.log(`✓ главная: ${state.main}`);
}

const md = ['# Telegraph', '', `Главная страница: ${state.main}`, '', ...arts.map((a) => `- [${a.title}](${state.articles[a.slug]})`), ''].join('\n');
fs.writeFileSync(OUT, md);
console.log(`Опубликовано статей: ${Object.keys(state.articles).length} из ${arts.length}`);
console.log(`Ссылки: ${OUT}`);
