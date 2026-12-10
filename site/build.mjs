import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { templates, categories } from '../src/templates/index.js';
import { blankValues, finalize } from '../src/tpl.js';
import { toHtml } from '../src/doc-model.js';
import { renderDocx } from '../src/docx.js';
import { articles } from './articles.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, 'dist');
const YEAR = new Date().getFullYear();
const brand = config.brand;
const siteUrl = config.siteUrl.replace(/\/+$/, '');
const botUsername = config.botUsername || 'your_bot';
const telegraphFile = path.join(HERE, '..', 'promo', 'telegraph.json');
const telegraph = fs.existsSync(telegraphFile) ? JSON.parse(fs.readFileSync(telegraphFile, 'utf8')) : { main: null, articles: {} };
const freeN = config.freeDocs;
const freeLine = freeN === 1 ? 'Первый документ бесплатно' : `Первые ${freeN} документа бесплатно`;
const freeLineLong = freeN === 1 ? 'Первый документ — бесплатно' : `Первые ${freeN} документа — бесплатно`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const botLink = (payload = '') => `https://t.me/${botUsername}${payload ? `?start=${payload}` : ''}`;
const withYear = (s) => String(s).replace(/\b20\d{2}\b/, String(YEAR));
const label = (f, v) => (typeof f.label === 'function' ? f.label(v) : f.label);

function layout({ title, description, prefix = '', canonical = '', jsonLd = null, body }) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${prefix}og-image.png">
${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}
${config.googleVerification ? `<meta name="google-site-verification" content="${esc(config.googleVerification)}">` : ''}
<link rel="stylesheet" href="${prefix}style.css">
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>` : ''}
</head>
<body>
<header class="site-header">
  <div class="container">
    <a class="brand" href="${prefix}index.html">${esc(brand)}</a>
    <nav>
      <a href="${prefix}index.html#docs">Документы</a>
      <a href="${prefix}index.html#how">Как это работает</a>
      <a href="${prefix}index.html#pricing">Тарифы</a>
      <a href="${prefix}blog/index.html">Статьи</a>
      <a href="${prefix}index.html#faq">Вопросы</a>
    </nav>
    <a class="btn btn-sm" href="${botLink()}">Открыть бота</a>
  </div>
</header>
<main>
${body}
</main>
<footer class="site-footer">
  <div class="container">
    <div>© ${YEAR} ${esc(brand)}. Шаблоны документов носят информационный характер и не являются юридической консультацией.</div>
    <div><a href="${botLink()}">Telegram-бот</a></div>
  </div>
</footer>
</body>
</html>
`;
}

const card = (t, prefix = '') => `<a class="card" href="${prefix}docs/${t.id}.html"><h3>${esc(t.title)}</h3><p>${esc(t.description)}</p></a>`;
const articleCard = (a, prefix = '') => `<a class="card" href="${prefix}blog/${a.slug}.html"><h3>${esc(a.title)}</h3><p>${esc(a.description)}</p></a>`;

const faq = [
  ['Это юридическая консультация?', 'Нет. Бот собирает документ по проверенному шаблону на основе ваших ответов. Перед подписанием проверьте документ под свою ситуацию.'],
  ['В каком виде придёт документ?', 'Два файла: PDF для печати и DOCX, который можно открыть в Word и отредактировать.'],
  ['Как оплатить?', `Оплата проходит внутри Telegram (Telegram Stars). ${freeLineLong}, дальше по тарифам ниже.`],
  ['Можно ли изменить ответы?', 'Да. Пока документ не оплачен, на экране проверки есть кнопка «Изменить ответ» — можно поправить любое поле.'],
  ['Нужно ли регистрироваться?', 'Нет. Всё происходит в Telegram: выбираете документ, отвечаете на вопросы, получаете файлы.'],
  ['Куда попадают мои данные?', 'Ответы используются только для формирования документа и не передаются третьим лицам.'],
];

function buildIndex() {
  const body = `
<section class="hero">
  <div class="container">
    <h1>Договор за 2 минуты — прямо в Telegram</h1>
    <p class="lead">Ответьте на несколько вопросов и получите готовый документ: PDF для печати и DOCX для правки. Без регистрации и поездок к юристу.</p>
    <div class="actions">
      <a class="btn" href="${botLink()}">Создать документ</a>
      <a class="btn btn-ghost" href="#docs">Смотреть шаблоны</a>
    </div>
    <div class="points">
      <span>${freeLine}</span>
      <span>${templates.length} готовых шаблонов</span>
      <span>Оплата внутри Telegram</span>
    </div>
  </div>
</section>

<section id="docs">
  <div class="container">
    <h2>Документы</h2>
    ${categories
      .map(
        (cat) => `<div class="cat">
      <h3>${esc(cat)}</h3>
      <div class="cards">${templates.filter((t) => t.category === cat).map((t) => card(t)).join('')}</div>
    </div>`,
      )
      .join('\n    ')}
  </div>
</section>

<section id="how">
  <div class="container">
    <h2>Как это работает</h2>
    <div class="steps">
      <div class="step"><div class="num">1</div><h3>Выберите документ</h3><p>Откройте бота и нажмите на нужный шаблон.</p></div>
      <div class="step"><div class="num">2</div><h3>Ответьте на вопросы</h3><p>Бот спрашивает только то, что нужно для документа. Можно вернуться на шаг назад.</p></div>
      <div class="step"><div class="num">3</div><h3>Получите файлы</h3><p>Готовый PDF и DOCX приходят в чат. Их можно сразу распечатать или отредактировать.</p></div>
    </div>
  </div>
</section>

<section id="pricing">
  <div class="container">
    <h2>Тарифы</h2>
    <div class="prices">
      <div class="price"><h3>${freeN === 1 ? 'Первый документ' : `Первые ${freeN} документа`}</h3><div class="amount">0 ⭐</div><p>Бесплатно для новых пользователей</p></div>
      <div class="price"><h3>Один документ</h3><div class="amount">${config.priceDoc} ⭐</div><p>PDF и DOCX, без ограничений по правке</p></div>
      <div class="price best"><h3>Безлимит на ${config.proDays} дней</h3><div class="amount">${config.pricePro} ⭐</div><p>Все документы без ограничений</p><ul><li>Любое количество документов</li><li>Все шаблоны каталога</li></ul></div>
    </div>
    <p class="note">Оплата проходит внутри Telegram (Telegram Stars). Цены указаны в звёздах Telegram.</p>
  </div>
</section>

<section id="blog">
  <div class="container">
    <h2>Полезные статьи</h2>
    <div class="cards">${articles.map((a) => articleCard(a)).join('')}</div>
  </div>
</section>

<section id="faq" class="faq">
  <div class="container">
    <h2>Частые вопросы</h2>
    ${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n    ')}
  </div>
</section>

<section>
  <div class="container">
    <div class="cta">
      <div>
        <h2>Попробуйте бесплатно</h2>
        <p>${freeN === 1 ? 'Первый документ' : `Первые ${freeN} документа`} — за счёт сервиса. Посмотрите, как это работает, и решите сами.</p>
      </div>
      <a class="btn" href="${botLink()}">Открыть бота</a>
    </div>
  </div>
</section>`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };

  return layout({
    title: `${brand} — договоры, расписки и претензии за 2 минуты в Telegram`,
    description: `Готовые документы онлайн: ${templates.length} шаблонов договоров, расписок, претензий и исков. Заполните в Telegram-боте и получите PDF и DOCX. ${freeLine}.`,
    canonical: siteUrl ? `${siteUrl}/` : '',
    jsonLd,
    body,
  });
}

function buildDocPage(doc) {
  const blank = blankValues(doc);
  const blocks = finalize(doc.build(blank));
  const fields = doc.fields.filter((f) => !f.when || f.when(blank)).map((f) => label(f, blank));
  const related = templates.filter((t) => t.category === doc.category && t.id !== doc.id).slice(0, 4);
  const reads = articles.filter((a) => a.doc === doc.id);
  const title = withYear(doc.seoTitle);
  const body = `
<div class="container">
  <nav class="breadcrumbs"><a href="../index.html">Главная</a> → <a href="../index.html#docs">Документы</a> → ${esc(doc.title)}</nav>
  <div class="doc-head">
    <h1>${esc(title)}</h1>
    <p>${esc(doc.description)}</p>
    <div class="doc-actions">
      <a class="btn" href="${botLink(`doc_${doc.id}`)}">Заполнить онлайн в Telegram</a>
      <a class="btn btn-ghost" href="../blank/${doc.id}.docx" download>Скачать пустой бланк (.docx)</a>
    </div>
    <p class="note">В боте вы отвечаете на ${fields.length} коротких вопросов и получаете заполненный документ в PDF и DOCX. ${freeLineLong}.</p>
  </div>
</div>

<section>
  <div class="container">
    <h2>Что нужно указать</h2>
    <div class="fields"><ol>${fields.map((f) => `<li>${esc(f)}</li>`).join('')}</ol></div>
  </div>
</section>

${
  reads.length
    ? `<section>
  <div class="container">
    <h2>Читайте также</h2>
    <div class="cards">${reads.map((a) => articleCard(a, '../')).join('')}</div>
  </div>
</section>`
    : ''
}

<section>
  <div class="container">
    <h2>Образец документа</h2>
    <article class="paper">${toHtml(blocks)}</article>
    <p class="note">Пустые места заполняются вашими данными в боте. Перед подписанием проверьте документ под свою ситуацию — это шаблон, а не юридическая консультация.</p>
  </div>
</section>

${
  related.length
    ? `<section>
  <div class="container">
    <h2>Похожие документы</h2>
    <div class="cards">${related.map((t) => card(t, '../')).join('')}</div>
  </div>
</section>`
    : ''
}`;

  return layout({
    title: `${title} | ${brand}`,
    description: doc.description,
    prefix: '../',
    canonical: siteUrl ? `${siteUrl}/docs/${doc.id}.html` : '',
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: title, description: doc.description },
    body,
  });
}

function blocksToHtml(blocks) {
  const out = [];
  let list = [];
  const flush = () => {
    if (list.length) {
      out.push(`<ul>${list.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`);
      list = [];
    }
  };
  for (const b of blocks) {
    if (b.startsWith('## ')) {
      flush();
      out.push(`<h2>${esc(b.slice(3))}</h2>`);
    } else if (b.startsWith('- ')) {
      list.push(b.slice(2));
    } else {
      flush();
      out.push(`<p>${esc(b)}</p>`);
    }
  }
  flush();
  return out.join('\n');
}

function buildBlogIndex() {
  const body = `
<div class="container">
  <nav class="breadcrumbs"><a href="../index.html">Главная</a> → Статьи</nav>
  <div class="doc-head">
    <h1>Статьи о документах</h1>
    <p>Разбираем, как оформлять договоры, расписки и претензии, чтобы они защищали ваши права.</p>
  </div>
  <div class="cards">${articles.map((a) => articleCard(a)).join('')}</div>
</div>`;
  return layout({
    title: `Статьи о документах | ${brand}`,
    description: 'Как правильно составить расписку, договор аренды, претензию или иск: короткие разборы с образцами.',
    prefix: '../',
    canonical: siteUrl ? `${siteUrl}/blog/index.html` : '',
    body,
  });
}

function buildArticle(a) {
  const doc = templates.find((t) => t.id === a.doc);
  const others = articles.filter((x) => x.slug !== a.slug).slice(0, 3);
  const body = `
<div class="container">
  <nav class="breadcrumbs"><a href="../index.html">Главная</a> → <a href="index.html">Статьи</a> → ${esc(a.title)}</nav>
  <article class="article">
    <h1>${esc(a.title)}</h1>
    <p class="lead">${esc(a.description)}</p>
    ${blocksToHtml(a.blocks)}
    ${
      doc
        ? `<div class="cta-inline">
      <div>
        <h3>Нужен документ?</h3>
        <p>Соберите «${esc(doc.title)}» за 2 минуты: PDF и DOCX сразу в чат.</p>
      </div>
      <div class="actions">
        <a class="btn" href="${botLink(`doc_${doc.id}`)}">Создать в Telegram</a>
        <a class="btn btn-ghost" href="../docs/${doc.id}.html">Посмотреть образец</a>
      </div>
    </div>`
        : ''
    }
    <p class="note">Материал носит справочный характер и не является юридической консультацией.</p>
  </article>
  <section>
    <h2>Ещё по теме</h2>
    <div class="cards">${others.map((x) => articleCard(x)).join('')}</div>
  </section>
</div>`;
  return layout({
    title: `${a.title} | ${brand}`,
    description: a.description,
    prefix: '../',
    canonical: telegraph.articles[a.slug] || (siteUrl ? `${siteUrl}/blog/${a.slug}.html` : ''),
    jsonLd: { '@context': 'https://schema.org', '@type': 'Article', headline: a.title, description: a.description },
    body,
  });
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, 'docs'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'blank'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'blog'), { recursive: true });
fs.copyFileSync(path.join(HERE, 'style.css'), path.join(DIST, 'style.css'));
fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
const ogImage = path.join(HERE, '..', 'promo', 'og-image.png');
if (fs.existsSync(ogImage)) fs.copyFileSync(ogImage, path.join(DIST, 'og-image.png'));
fs.writeFileSync(path.join(DIST, 'index.html'), buildIndex());
if (config.googleVerificationFile) {
  fs.writeFileSync(path.join(DIST, config.googleVerificationFile), `google-site-verification: ${config.googleVerificationFile}
`);
}

for (const doc of templates) {
  fs.writeFileSync(path.join(DIST, 'docs', `${doc.id}.html`), buildDocPage(doc));
  const blankBlocks = finalize(doc.build(blankValues(doc)));
  fs.writeFileSync(path.join(DIST, 'blank', `${doc.id}.docx`), await renderDocx(blankBlocks, { title: doc.title }));
}

fs.writeFileSync(path.join(DIST, 'blog', 'index.html'), buildBlogIndex());
for (const a of articles) fs.writeFileSync(path.join(DIST, 'blog', `${a.slug}.html`), buildArticle(a));

const urls = ['', ...templates.map((t) => `docs/${t.id}.html`), 'blog/index.html', ...articles.map((a) => `blog/${a.slug}.html`)];
fs.writeFileSync(
  path.join(DIST, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .filter(() => siteUrl)
    .map((u) => `  <url><loc>${siteUrl}/${u}</loc></url>`)
    .join('\n')}\n</urlset>\n`,
);
fs.writeFileSync(path.join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n${siteUrl ? `Sitemap: ${siteUrl}/sitemap.xml\n` : ''}`);

console.log(`Сайт собран: ${DIST}`);
console.log(`Страниц: ${templates.length + 1} документов + ${articles.length + 1} статей, бланков: ${templates.length}`);
if (!config.botUsername) console.log('ВНИМАНИЕ: BOT_USERNAME не задан — ссылки ведут на t.me/your_bot. Заполните .env и пересоберите сайт.');
if (!siteUrl) console.log('ВНИМАНИЕ: SITE_URL не задан — canonical и sitemap без домена.');
