import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { templates, templatesUa, categories, categoriesUa } from '../src/templates/index.js';
import { blankValues, finalize } from '../src/tpl.js';
import { toHtml } from '../src/doc-model.js';
import { renderDocx } from '../src/docx.js';
import { articles } from './articles.mjs';
import { articlesUa } from './articles-ua.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, 'dist');
const YEAR = new Date().getFullYear();
const brand = config.brand;
const siteUrl = config.siteUrl.replace(/\/+$/, '');
const botUsername = config.botUsername || 'your_bot';
const freeN = config.freeDocs;
const STAR_USD = 0.02;
const USD_UAH = 45.3;
const uahApprox = (stars) => Math.round((stars * STAR_USD * USD_UAH) / 10) * 10;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const botLink = (payload = '') => `https://t.me/${botUsername}${payload ? `?start=${payload}` : ''}`;
const withYear = (s) => String(s).replace(/\b20\d{2}\b/, String(YEAR));
const label = (f, v) => (typeof f.label === 'function' ? f.label(v) : f.label);
const readJson = (name) => {
  const file = path.join(HERE, '..', 'promo', name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { main: null, articles: {} };
};

const LANGS = {
  ru: {
    dir: '',
    templates,
    categories,
    articles,
    telegraph: readJson('telegraph.json'),
    docId: (t) => t.id,
    other: { dir: 'uk', label: 'Українська' },
    freeLine: freeN === 1 ? 'Первый документ бесплатно' : `Первые ${freeN} документа бесплатно`,
    freeLineLong: freeN === 1 ? 'Первый документ — бесплатно' : `Первые ${freeN} документа — бесплатно`,
    s: {
      nav: ['Документы', 'Как это работает', 'Тарифы', 'Статьи', 'Вопросы'],
      openBot: 'Открыть бота',
      heroTitle: 'Договор за 2 минуты — прямо в Telegram',
      heroLead: 'Ответьте на несколько вопросов и получите готовый документ: PDF для печати и DOCX для правки. Без регистрации и поездок к юристу.',
      ctaCreate: 'Создать документ',
      ctaSee: 'Смотреть шаблоны',
      points: ['{free}', '{n} готовых шаблонов', 'Оплата внутри Telegram'],
      docs: 'Документы',
      how: 'Как это работает',
      pricing: 'Тарифы',
      blog: 'Полезные статьи',
      faq: 'Частые вопросы',
      steps: [
        ['Выберите документ', 'Откройте бота и нажмите на нужный шаблон.'],
        ['Ответьте на вопросы', 'Бот спрашивает только то, что нужно для документа. Можно вернуться на шаг назад.'],
        ['Получите файлы', 'Готовый PDF и DOCX приходят в чат. Их можно сразу распечатать или отредактировать.'],
      ],
      priceFreeTitle: freeN === 1 ? 'Первый документ' : `Первые ${freeN} документа`,
      priceFreeText: 'Бесплатно для новых пользователей',
      priceOne: 'Один документ',
      priceOneText: 'PDF и DOCX, без ограничений по правке',
      pricePro: 'Безлимит на {days} дней',
      priceProText: 'Все документы без ограничений',
      priceProItems: ['Любое количество документов', 'Все шаблоны каталога'],
      priceBiz: 'Бизнес на {days} дней',
      priceBizText: 'Для бухгалтеров, ФОП и малого бизнеса',
      priceBizItems: ['Безлимит документов', 'PDF и DOCX без подписи бота', 'Приоритетная поддержка'],
      priceBizMore: 'Подробнее о тарифе',
      bizNav: 'Для бизнеса',
      priceNote: 'Оплата проходит внутри Telegram (Telegram Stars). Цены указаны в звёздах Telegram.',
      ctaTitle: 'Попробуйте бесплатно',
      ctaText: '{free} — за счёт сервиса. Посмотрите, как это работает, и решите сами.',
      ctaBtn: 'Открыть бота',
      footer: 'Шаблоны документов носят информационный характер и не являются юридической консультацией.',
      homeTitle: '{brand} — договоры, расписки и претензии за 2 минуты в Telegram',
      homeDesc: 'Готовые документы онлайн: {n} шаблонов договоров, расписок, претензий и исков. Заполните в Telegram-боте и получите PDF и DOCX. {free}.',
      faq: [
        ['Это юридическая консультация?', 'Нет. Бот собирает документ по проверенному шаблону на основе ваших ответов. Перед подписанием проверьте документ под свою ситуацию.'],
        ['В каком виде придёт документ?', 'Два файла: PDF для печати и DOCX, который можно открыть в Word и отредактировать.'],
        ['Как оплатить?', 'Оплата проходит внутри Telegram (Telegram Stars). {freeLong}, дальше по тарифам ниже.'],
        ['Можно ли изменить ответы?', 'Да. Пока документ не оплачен, на экране проверки есть кнопка «Изменить ответ» — можно поправить любое поле.'],
        ['Нужно ли регистрироваться?', 'Нет. Всё происходит в Telegram: выбираете документ, отвечаете на вопросы, получаете файлы.'],
        ['Куда попадают мои данные?', 'Ответы используются только для формирования документа и не передаются третьим лицам.'],
      ],
      docFields: 'Что нужно указать',
      docSample: 'Образец документа',
      docRead: 'Читайте также',
      docRelated: 'Похожие документы',
      docNote: 'В боте вы отвечаете на {n} коротких вопросов и получаете заполненный документ в PDF и DOCX. {free}.',
      docSampleNote: 'Пустые места заполняются вашими данными в боте. Перед подписанием проверьте документ под свою ситуацию — это шаблон, а не юридическая консультация.',
      fillBtn: 'Заполнить онлайн в Telegram',
      blankBtn: 'Скачать пустой бланк (.docx)',
      otherDoc: 'Українська версія',
      blogTitle: 'Статьи о документах',
      blogLead: 'Разбираем, как оформлять договоры, расписки и претензии, чтобы они защищали ваши права.',
      articleNeed: 'Нужен документ?',
      articleNeedText: 'Соберите «{title}» за 2 минуты: PDF и DOCX сразу в чат.',
      articleCreate: 'Создать в Telegram',
      articleSample: 'Посмотреть образец',
      articleNote: 'Материал носит справочный характер и не является юридической консультацией.',
      articleMore: 'Ещё по теме',
      home: 'Главная',
      articles: 'Статьи',
      biz: {
        title: 'Тариф «Бизнес» — документы без ограничений | {brand}',
        desc: 'Безлимит документов на месяц для бухгалтеров, ФОП и малого бизнеса: договоры, акты, расписки, заявления. PDF и DOCX без подписи бота.',
        h1: 'Тариф «Бизнес»',
        lead: 'Для бухгалтеров, ФОП, кадровиков, учителей и небольших компаний, которым документы нужны постоянно, а не один раз.',
        price: '{price} ⭐ на {days} дней',
        priceNote: 'Оплата внутри Telegram, без регистрации на сайте. Подписка действует {days} дней с момента оплаты.',
        items: [
          ['Безлимит документов', 'Создавайте сколько нужно документов — без счётчика и доплат за каждый файл.'],
          ['Без подписи бота', 'В PDF и DOCX нет строки «Сформировано в Telegram-боте» — документ выглядит как ваш.'],
          ['Все шаблоны каталога', '{n} документов: договоры, акты, расписки, претензии, заявления, кадровые и бухгалтерские формы.'],
          ['Приоритетная поддержка', 'Вопросы по документам и оплате через команду /support в боте.'],
        ],
        who: 'Кому подойдёт',
        whoItems: ['Бухгалтеры и бухгалтерские бюро', 'ФОП и малый бизнес', 'Кадровики и HR', 'Учителя и школы', 'Юристы, риелторы, агентства'],
        how: 'Как подключить',
        steps: [
          ['Откройте бота', 'Кнопка ниже сразу открывает экран тарифов.'],
          ['Выберите «Бизнес»', 'Оплата проходит внутри Telegram — без карты и без регистрации на сайте.'],
          ['Работайте', 'Документы приходят в чат в PDF и DOCX, сколько бы вы их ни создавали.'],
        ],
        faq: 'Частые вопросы',
        faqItems: [
          ['Чем «Бизнес» отличается от обычного безлимита?', 'В документах нет подписи бота и поддержка отвечает в приоритетном порядке. Обычный безлимит дешевле, но подпись остаётся.'],
          ['Можно ли оплатить по счёту или картой?', 'Сейчас оплата только внутри Telegram (Telegram Stars). Если нужна оплата по счёту — напишите в поддержку бота, обсудим.'],
          ['Что будет, когда срок закончится?', 'Подписка закончится, документы снова будут с подписью бота. Продлить можно тем же способом.'],
          ['Куда попадают данные клиентов?', 'Ответы используются только для формирования документа и не передаются третьим лицам.'],
        ],
        cta: 'Подключить «Бизнес»',
        all: 'Все тарифы',
        note: 'Шаблоны документов носят информационный характер и не являются юридической консультацией.',
      },
    },
  },
  ua: {
    dir: 'uk',
    templates: templatesUa,
    categories: categoriesUa,
    articles: articlesUa,
    telegraph: readJson('telegraph-ua.json'),
    docId: (t) => t.id.replace(/-ua$/, ''),
    other: { dir: '', label: 'Русский' },
    freeLine: freeN === 1 ? 'Перший документ безкоштовно' : `Перші ${freeN} документи безкоштовно`,
    freeLineLong: freeN === 1 ? 'Перший документ — безкоштовно' : `Перші ${freeN} документи — безкоштовно`,
    s: {
      nav: ['Документи', 'Як це працює', 'Тарифи', 'Статті', 'Питання'],
      openBot: 'Відкрити бота',
      heroTitle: 'Договір за 2 хвилини — прямо в Telegram',
      heroLead: 'Дайте відповіді на кілька запитань і отримайте готовий документ: PDF для друку та DOCX для правки. Без реєстрації та поїздок до юриста.',
      ctaCreate: 'Створити документ',
      ctaSee: 'Дивитися шаблони',
      points: ['{free}', '{n} готових шаблонів', 'Оплата в Telegram'],
      docs: 'Документи',
      how: 'Як це працює',
      pricing: 'Тарифи',
      blog: 'Корисні статті',
      faq: 'Часті питання',
      steps: [
        ['Оберіть документ', 'Відкрийте бота і натисніть потрібний шаблон.'],
        ['Дайте відповіді на запитання', 'Бот питає лише те, що потрібно для документа. Можна повернутися на крок назад.'],
        ['Отримайте файли', 'Готовий PDF і DOCX приходять у чат. Їх можна одразу роздрукувати або відредагувати.'],
      ],
      priceFreeTitle: freeN === 1 ? 'Перший документ' : `Перші ${freeN} документи`,
      priceFreeText: 'Безкоштовно для нових користувачів',
      priceOne: 'Один документ',
      priceOneText: 'PDF і DOCX, без обмежень щодо правки',
      pricePro: 'Безліміт на {days} днів',
      priceProText: 'Усі документи без обмежень',
      priceProItems: ['Будь-яка кількість документів', 'Усі шаблони каталогу'],
      priceBiz: 'Бізнес на {days} днів',
      priceBizText: 'Для бухгалтерів, ФОП і малого бізнесу',
      priceBizItems: ['Безліміт документів', 'PDF і DOCX без підпису бота', 'Пріоритетна підтримка'],
      priceBizMore: 'Детальніше про тариф',
      bizNav: 'Для бізнесу',
      priceNote: 'Оплата проходить у Telegram (Telegram Stars). Ціни вказано у зірках Telegram.',
      ctaTitle: 'Спробуйте безкоштовно',
      ctaText: '{free} — за рахунок сервісу. Подивіться, як це працює, і вирішіть самі.',
      ctaBtn: 'Відкрити бота',
      footer: 'Шаблони документів мають інформаційний характер і не є юридичною консультацією.',
      homeTitle: '{brand} — договори, розписки та претензії за 2 хвилини в Telegram',
      homeDesc: 'Готові документи онлайн: {n} шаблонів договорів, розписок, претензій і позовів. Заповніть у Telegram-боті та отримайте PDF і DOCX. {free}.',
      faq: [
        ['Це юридична консультація?', 'Ні. Бот збирає документ за перевіреним шаблоном на основі ваших відповідей. Перед підписанням перевірте документ під свою ситуацію.'],
        ['У якому вигляді надійде документ?', 'Два файли: PDF для друку та DOCX, який можна відкрити в Word і відредагувати.'],
        ['Як оплатити?', 'Оплата проходить у Telegram (Telegram Stars). {freeLong}, далі за тарифами нижче.'],
        ['Чи можна змінити відповіді?', 'Так. Поки документ не оплачено, на екрані перевірки є кнопка «Змінити відповідь» — можна виправити будь-яке поле.'],
        ['Чи потрібно реєструватися?', 'Ні. Усе відбувається в Telegram: обираєте документ, відповідаєте на запитання, отримуєте файли.'],
        ['Куди потрапляють мої дані?', 'Відповіді використовуються лише для формування документа і не передаються третім особам.'],
      ],
      docFields: 'Що потрібно вказати',
      docSample: 'Зразок документа',
      docRead: 'Читайте також',
      docRelated: 'Схожі документи',
      docNote: 'У боті ви відповідаєте на {n} коротких запитань і отримуєте заповнений документ у PDF та DOCX. {free}.',
      docSampleNote: 'Порожні місця заповнюються вашими даними в боті. Перед підписанням перевірте документ під свою ситуацію — це шаблон, а не юридична консультація.',
      fillBtn: 'Заповнити онлайн у Telegram',
      blankBtn: 'Завантажити порожній бланк (.docx)',
      otherDoc: 'Русская версия',
      blogTitle: 'Статті про документи',
      blogLead: 'Розбираємо, як оформлювати договори, розписки та претензії, щоб вони захищали ваші права.',
      articleNeed: 'Потрібен документ?',
      articleNeedText: 'Зберіть «{title}» за 2 хвилини: PDF і DOCX одразу в чат.',
      articleCreate: 'Створити в Telegram',
      articleSample: 'Подивитися зразок',
      articleNote: 'Матеріал має довідковий характер і не є юридичною консультацією.',
      articleMore: 'Ще за темою',
      home: 'Головна',
      articles: 'Статті',
      biz: {
        title: 'Тариф «Бізнес» — документи без обмежень | {brand}',
        desc: 'Безліміт документів на місяць для бухгалтерів, ФОП і малого бізнесу: договори, акти, розписки, заяви. PDF і DOCX без підпису бота.',
        h1: 'Тариф «Бізнес»',
        lead: 'Для бухгалтерів, ФОП, кадровиків, учителів і невеликих компаній, яким документи потрібні постійно, а не один раз.',
        price: '{price} ⭐ на {days} днів',
        priceNote: 'Орієнтовно {uah} грн на місяць за поточним курсом купівлі Stars у Telegram. Підписка діє {days} днів з моменту оплати.',
        items: [
          ['Безліміт документів', 'Створюйте скільки потрібно документів — без лічильника і доплат за кожен файл.'],
          ['Без підпису бота', 'У PDF і DOCX немає рядка «Сформовано в Telegram-боті» — документ виглядає як ваш.'],
          ['Усі шаблони каталогу', '{n} документів: договори, акти, розписки, претензії, заяви, кадрові та бухгалтерські форми.'],
          ['Пріоритетна підтримка', 'Питання щодо документів і оплати — через команду /support у боті.'],
        ],
        who: 'Кому підійде',
        whoItems: ['Бухгалтери та бухгалтерські бюро', 'ФОП і малий бізнес', 'Кадровики та HR', 'Учителі та школи', 'Юристи, ріелтори, агентства'],
        how: 'Як підключити',
        steps: [
          ['Відкрийте бота', 'Кнопка нижче одразу відкриває екран тарифів.'],
          ['Оберіть «Бізнес»', 'Оплата проходить у Telegram — без картки та без реєстрації на сайті.'],
          ['Працюйте', 'Документи приходять у чат у PDF і DOCX, скільки б ви їх не створювали.'],
        ],
        faq: 'Часті запитання',
        faqItems: [
          ['Чим «Бізнес» відрізняється від звичайного безліміту?', 'У документах немає підпису бота, а підтримка відповідає в пріоритетному порядку. Звичайний безліміт дешевший, але підпис залишається.'],
          ['Чи можна оплатити за рахунком або карткою?', 'Зараз оплата лише в Telegram (Telegram Stars). Якщо потрібна оплата за рахунком — напишіть у підтримку бота, обговоримо.'],
          ['Що буде, коли термін закінчиться?', 'Підписка закінчиться, документи знову будуть із підписом бота. Продовжити можна тим самим способом.'],
          ['Куди потрапляють дані клієнтів?', 'Відповіді використовуються лише для формування документа і не передаються третім особам.'],
        ],
        cta: 'Підключити «Бізнес»',
        all: 'Усі тарифи',
        note: 'Шаблони документів мають інформаційний характер і не є юридичною консультацією.',
      },
    },
  },
};

const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`));

function layout(langKey, { title, description, prefix, langPrefix, canonical = '', jsonLd = null, body }) {
  const L = LANGS[langKey];
  const s = L.s;
  const home = `${prefix}index.html`;
  const otherHome = `${prefix}${L.other.dir ? `${L.other.dir}/` : ''}index.html`;
  return `<!doctype html>
<html lang="${langKey}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}
<link rel="stylesheet" href="${prefix}style.css">
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>` : ''}
</head>
<body>
<header class="site-header">
  <div class="container">
    <a class="brand" href="${home}">${esc(brand)}</a>
    <nav>
      <a href="${home}#docs">${s.nav[0]}</a>
      <a href="${home}#how">${s.nav[1]}</a>
      <a href="${home}#pricing">${s.nav[2]}</a>
      <a href="${langPrefix}blog/index.html">${s.nav[3]}</a>
      <a href="${home}#faq">${s.nav[4]}</a>
      <a href="${otherHome}">${L.other.label}</a>
    </nav>
    <a class="btn btn-sm" href="${botLink()}">${s.openBot}</a>
  </div>
</header>
<main>
${body}
</main>
<footer class="site-footer">
  <div class="container">
    <div>© ${YEAR} ${esc(brand)}. ${s.footer}</div>
    <div><a href="${prefix}${L.dir ? `${L.dir}/` : ''}biz.html">${s.bizNav}</a> · <a href="${botLink()}">Telegram</a></div>
  </div>
</footer>
</body>
</html>
`;
}

const card = (t, langKey, prefix) => {
  const L = LANGS[langKey];
  return `<a class="card" href="${prefix}${L.dir ? `${L.dir}/` : ''}docs/${L.docId(t)}.html"><h3>${esc(t.title)}</h3><p>${esc(t.description)}</p></a>`;
};
const articleCard = (a, langKey, prefix) => {
  const L = LANGS[langKey];
  return `<a class="card" href="${prefix}${L.dir ? `${L.dir}/` : ''}blog/${a.slug}.html"><h3>${esc(a.title)}</h3><p>${esc(a.description)}</p></a>`;
};

function buildIndex(langKey) {
  const L = LANGS[langKey];
  const s = L.s;
  const prefix = L.dir ? '../' : '';
  const vars = { free: L.freeLine, freeLong: L.freeLineLong, n: L.templates.length, days: config.proDays, bdays: config.bizDays };
  const body = `
<section class="hero">
  <div class="container">
    <h1>${s.heroTitle}</h1>
    <p class="lead">${s.heroLead}</p>
    <div class="actions">
      <a class="btn" href="${botLink()}">${s.ctaCreate}</a>
      <a class="btn btn-ghost" href="#docs">${s.ctaSee}</a>
    </div>
    <div class="points">
      ${s.points.map((p) => `<span>${fill(p, vars)}</span>`).join('\n      ')}
    </div>
  </div>
</section>

<section id="docs">
  <div class="container">
    <h2>${s.docs}</h2>
    ${L.categories
      .map(
        (cat) => `<div class="cat">
      <h3>${esc(cat)}</h3>
      <div class="cards">${L.templates.filter((t) => t.category === cat).map((t) => card(t, langKey, '')).join('')}</div>
    </div>`,
      )
      .join('\n    ')}
  </div>
</section>

<section id="how">
  <div class="container">
    <h2>${s.how}</h2>
    <div class="steps">
      ${s.steps.map(([title, text], i) => `<div class="step"><div class="num">${i + 1}</div><h3>${title}</h3><p>${text}</p></div>`).join('\n      ')}
    </div>
  </div>
</section>

<section id="pricing">
  <div class="container">
    <h2>${s.pricing}</h2>
    <div class="prices">
      <div class="price"><h3>${s.priceFreeTitle}</h3><div class="amount">0 ⭐</div><p>${s.priceFreeText}</p></div>
      <div class="price"><h3>${s.priceOne}</h3><div class="amount">${config.priceDoc} ⭐</div><p>${s.priceOneText}</p></div>
      <div class="price best"><h3>${fill(s.pricePro, vars)}</h3><div class="amount">${config.pricePro} ⭐</div><p>${s.priceProText}</p><ul>${s.priceProItems.map((i) => `<li>${i}</li>`).join('')}</ul></div>
      <div class="price"><h3>${fill(s.priceBiz, { days: config.bizDays })}</h3><div class="amount">${config.priceBiz} ⭐</div><p>${s.priceBizText}</p><ul>${s.priceBizItems.map((i) => `<li>${i}</li>`).join('')}</ul><p class="more"><a href="${L.dir ? `${L.dir}/` : ''}biz.html">${s.priceBizMore}</a></p></div>
    </div>
    <p class="note">${s.priceNote}</p>
  </div>
</section>

<section id="blog">
  <div class="container">
    <h2>${s.blog}</h2>
    <div class="cards">${L.articles.map((a) => articleCard(a, langKey, '')).join('')}</div>
  </div>
</section>

<section id="faq" class="faq">
  <div class="container">
    <h2>${s.faq}</h2>
    ${s.faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(fill(a, vars))}</p></details>`).join('\n    ')}
  </div>
</section>

<section>
  <div class="container">
    <div class="cta">
      <div>
        <h2>${s.ctaTitle}</h2>
        <p>${fill(s.ctaText, vars)}</p>
      </div>
      <a class="btn" href="${botLink()}">${s.ctaBtn}</a>
    </div>
  </div>
</section>`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: s.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: fill(a, vars) } })),
  };

  return layout(langKey, {
    title: fill(s.homeTitle, { brand }),
    description: fill(s.homeDesc, vars),
    prefix,
    langPrefix: '',
    canonical: siteUrl ? `${siteUrl}/${L.dir ? `${L.dir}/` : ''}` : '',
    jsonLd,
    body,
  });
}

function buildBiz(langKey) {
  const L = LANGS[langKey];
  const s = L.s;
  const b = s.biz;
  const prefix = L.dir ? '../' : '';
  const vars = { brand, price: config.priceBiz, days: config.bizDays, n: L.templates.length, uah: uahApprox(config.priceBiz) };
  const body = `
<section class="hero">
  <div class="container">
    <h1>${b.h1}</h1>
    <p class="lead">${b.lead}</p>
    <div class="actions">
      <a class="btn" href="${botLink('biz')}">${b.cta}</a>
      <a class="btn btn-ghost" href="${L.dir ? `${L.dir}/` : ''}index.html#pricing">${b.all}</a>
    </div>
    <div class="points">
      <span>${fill(b.price, vars)}</span>
      <span>${L.templates.length} ${langKey === 'ua' ? 'шаблонів' : 'шаблонов'}</span>
    </div>
  </div>
</section>

<section>
  <div class="container">
    <div class="prices">
      <div class="price best"><h3>${b.h1}</h3><div class="amount">${config.priceBiz} ⭐</div><p>${fill(b.priceNote, vars)}</p></div>
    </div>
  </div>
</section>

<section>
  <div class="container">
    <div class="cards">
      ${b.items.map(([title, text]) => `<div class="card"><h3>${title}</h3><p>${fill(text, vars)}</p></div>`).join('\n      ')}
    </div>
  </div>
</section>

<section>
  <div class="container">
    <h2>${b.who}</h2>
    <div class="cards">
      ${b.whoItems.map((w) => `<div class="card"><p>${w}</p></div>`).join('\n      ')}
    </div>
  </div>
</section>

<section>
  <div class="container">
    <h2>${b.how}</h2>
    <div class="steps">
      ${b.steps.map(([title, text], i) => `<div class="step"><div class="num">${i + 1}</div><h3>${title}</h3><p>${text}</p></div>`).join('\n      ')}
    </div>
  </div>
</section>

<section class="faq">
  <div class="container">
    <h2>${b.faq}</h2>
    ${b.faqItems.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n    ')}
  </div>
</section>

<section>
  <div class="container">
    <div class="cta">
      <div>
        <h2>${b.cta}</h2>
        <p>${fill(b.price, vars)}</p>
      </div>
      <a class="btn" href="${botLink('biz')}">${s.openBot}</a>
    </div>
    <p class="note">${b.note}</p>
  </div>
</section>`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: b.faqItems.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };

  return layout(langKey, {
    title: fill(b.title, vars),
    description: fill(b.desc, vars),
    prefix,
    langPrefix: '',
    canonical: siteUrl ? `${siteUrl}/${L.dir ? `${L.dir}/` : ''}biz.html` : '',
    jsonLd,
    body,
  });
}

function buildDocPage(t, langKey) {
  const L = LANGS[langKey];
  const s = L.s;
  const prefix = L.dir ? '../../' : '../';
  const blank = blankValues(t);
  const blocks = finalize(t.build(blank));
  const fields = t.fields.filter((f) => !f.when || f.when(blank)).map((f) => label(f, blank));
  const related = L.templates.filter((x) => x.category === t.category && x.id !== t.id).slice(0, 4);
  const reads = L.articles.filter((a) => a.doc === t.id);
  const id = L.docId(t);
  const title = withYear(t.seoTitle);
  const otherDoc = `${prefix}${L.other.dir ? `${L.other.dir}/` : ''}docs/${id}.html`;
  const body = `
<div class="container">
  <nav class="breadcrumbs"><a href="${prefix}index.html">${s.home}</a> → <a href="${prefix}index.html#docs">${s.docs}</a> → ${esc(t.title)}</nav>
  <div class="doc-head">
    <h1>${esc(title)}</h1>
    <p>${esc(t.description)}</p>
    <div class="doc-actions">
      <a class="btn" href="${botLink(`doc_${t.id}`)}">${s.fillBtn}</a>
      <a class="btn btn-ghost" href="${prefix}${L.dir ? `${L.dir}/` : ''}blank/${id}.docx" download>${s.blankBtn}</a>
      <a class="btn btn-ghost" href="${otherDoc}">${s.otherDoc}</a>
    </div>
    <p class="note">${fill(s.docNote, { n: fields.length, free: L.freeLineLong })}</p>
  </div>
</div>

<section>
  <div class="container">
    <h2>${s.docFields}</h2>
    <div class="fields"><ol>${fields.map((f) => `<li>${esc(f)}</li>`).join('')}</ol></div>
  </div>
</section>

${
  reads.length
    ? `<section>
  <div class="container">
    <h2>${s.docRead}</h2>
    <div class="cards">${reads.map((a) => articleCard(a, langKey, prefix)).join('')}</div>
  </div>
</section>`
    : ''
}

<section>
  <div class="container">
    <h2>${s.docSample}</h2>
    <article class="paper">${toHtml(blocks)}</article>
    <p class="note">${s.docSampleNote}</p>
  </div>
</section>

${
  related.length
    ? `<section>
  <div class="container">
    <h2>${s.docRelated}</h2>
    <div class="cards">${related.map((x) => card(x, langKey, prefix)).join('')}</div>
  </div>
</section>`
    : ''
}`;

  return layout(langKey, {
    title: `${title} | ${brand}`,
    description: t.description,
    prefix,
    langPrefix: '../',
    canonical: siteUrl ? `${siteUrl}/${L.dir ? `${L.dir}/` : ''}docs/${id}.html` : '',
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: title, description: t.description },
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

function buildBlogIndex(langKey) {
  const L = LANGS[langKey];
  const s = L.s;
  const prefix = L.dir ? '../../' : '../';
  const body = `
<div class="container">
  <nav class="breadcrumbs"><a href="${prefix}index.html">${s.home}</a> → ${s.articles}</nav>
  <div class="doc-head">
    <h1>${s.blogTitle}</h1>
    <p>${s.blogLead}</p>
  </div>
  <div class="cards">${L.articles.map((a) => articleCard(a, langKey, '')).join('')}</div>
</div>`;
  return layout(langKey, {
    title: `${s.blogTitle} | ${brand}`,
    description: s.blogLead,
    prefix,
    langPrefix: '',
    canonical: siteUrl ? `${siteUrl}/${L.dir ? `${L.dir}/` : ''}blog/index.html` : '',
    body,
  });
}

function buildArticle(a, langKey) {
  const L = LANGS[langKey];
  const s = L.s;
  const prefix = L.dir ? '../../' : '../';
  const doc = L.templates.find((t) => t.id === a.doc);
  const others = L.articles.filter((x) => x.slug !== a.slug).slice(0, 3);
  const body = `
<div class="container">
  <nav class="breadcrumbs"><a href="${prefix}index.html">${s.home}</a> → <a href="index.html">${s.articles}</a> → ${esc(a.title)}</nav>
  <article class="article">
    <h1>${esc(a.title)}</h1>
    <p class="lead">${esc(a.description)}</p>
    ${blocksToHtml(a.blocks)}
    ${
      doc
        ? `<div class="cta-inline">
      <div>
        <h3>${s.articleNeed}</h3>
        <p>${fill(s.articleNeedText, { title: esc(doc.title) })}</p>
      </div>
      <div class="actions">
        <a class="btn" href="${botLink(`doc_${doc.id}`)}">${s.articleCreate}</a>
        <a class="btn btn-ghost" href="../docs/${L.docId(doc)}.html">${s.articleSample}</a>
      </div>
    </div>`
        : ''
    }
    <p class="note">${s.articleNote}</p>
  </article>
  <section>
    <h2>${s.articleMore}</h2>
    <div class="cards">${others.map((x) => articleCard(x, langKey, '')).join('')}</div>
  </section>
</div>`;
  return layout(langKey, {
    title: `${a.title} | ${brand}`,
    description: a.description,
    prefix,
    langPrefix: '../',
    canonical: L.telegraph.articles[a.slug] || (siteUrl ? `${siteUrl}/${L.dir ? `${L.dir}/` : ''}blog/${a.slug}.html` : ''),
    jsonLd: { '@context': 'https://schema.org', '@type': 'Article', headline: a.title, description: a.description },
    body,
  });
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, 'docs'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'blank'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'blog'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'uk', 'docs'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'uk', 'blank'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'uk', 'blog'), { recursive: true });
fs.copyFileSync(path.join(HERE, 'style.css'), path.join(DIST, 'style.css'));
fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
const ogImage = path.join(HERE, '..', 'promo', 'og-image.png');
if (fs.existsSync(ogImage)) fs.copyFileSync(ogImage, path.join(DIST, 'og-image.png'));
if (config.googleVerificationFile) {
  fs.writeFileSync(path.join(DIST, config.googleVerificationFile), `google-site-verification: ${config.googleVerificationFile}\n`);
}

const urls = [];
for (const langKey of ['ru', 'ua']) {
  const L = LANGS[langKey];
  const base = L.dir ? path.join(DIST, L.dir) : DIST;
  const urlPrefix = L.dir ? `${L.dir}/` : '';
  fs.writeFileSync(path.join(base, 'index.html'), buildIndex(langKey));
  urls.push(urlPrefix);
  fs.writeFileSync(path.join(base, 'biz.html'), buildBiz(langKey));
  urls.push(`${urlPrefix}biz.html`);
  for (const t of L.templates) {
    const id = L.docId(t);
    fs.writeFileSync(path.join(base, 'docs', `${id}.html`), buildDocPage(t, langKey));
    fs.writeFileSync(path.join(base, 'blank', `${id}.docx`), await renderDocx(finalize(t.build(blankValues(t))), { title: t.title }));
    urls.push(`${urlPrefix}docs/${id}.html`);
  }
  fs.writeFileSync(path.join(base, 'blog', 'index.html'), buildBlogIndex(langKey));
  urls.push(`${urlPrefix}blog/index.html`);
  for (const a of L.articles) {
    fs.writeFileSync(path.join(base, 'blog', `${a.slug}.html`), buildArticle(a, langKey));
    urls.push(`${urlPrefix}blog/${a.slug}.html`);
  }
}

fs.writeFileSync(
  path.join(DIST, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .filter(() => siteUrl)
    .map((u) => `  <url><loc>${siteUrl}/${u}</loc></url>`)
    .join('\n')}\n</urlset>\n`,
);
fs.writeFileSync(path.join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n${siteUrl ? `Sitemap: ${siteUrl}/sitemap.xml\n` : ''}`);
if (config.indexnowKey) fs.writeFileSync(path.join(DIST, `${config.indexnowKey}.txt`), config.indexnowKey);

console.log(`Сайт собран: ${DIST}`);
console.log(`Страниц: ${urls.length}, бланков: ${templates.length + templatesUa.length}`);
if (!config.botUsername) console.log('ВНИМАНИЕ: BOT_USERNAME не задан — ссылки ведут на t.me/your_bot. Заполните .env и пересоберите сайт.');
if (!siteUrl) console.log('ВНИМАНИЕ: SITE_URL не задан — canonical и sitemap без домена.');
