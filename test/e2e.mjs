import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock } from './mock-tg.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'test', 'out');
fs.mkdirSync(OUT, { recursive: true });
const dbPath = path.join(ROOT, 'data', 'test.sqlite');
for (const ext of ['', '-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });

const mock = await startMock();
process.env.BOT_TOKEN = 'test';
process.env.TG_API_BASE = `http://127.0.0.1:${mock.port}`;
process.env.DB_PATH = dbPath;
process.env.ADMIN_IDS = '999';
process.env.FREE_DOCS = '1';
process.env.PRICE_DOC = '120';
process.env.PRICE_PRO = '390';
process.env.PRICE_BIZ = '299';
process.env.BIZ_DAYS = '30';

const { createBot } = await import('../src/bot.js');
const { getActiveSession, getPayment, getUser } = await import('../src/store.js');
const { getTemplate } = await import('../src/templates/index.js');
const { unzipSync, strFromU8 } = await import('fflate');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

const bot = createBot('test');
await bot.start();

let chatId = 1001;
let from = { id: chatId, first_name: 'Тест', username: 'tester' };
let chat = { id: chatId, type: 'private' };
const useChat = (id, name) => {
  chatId = id;
  from = { id, first_name: name, username: `user${id}` };
  chat = { id, type: 'private' };
};
let cqN = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let checks = 0;

function assert(cond, msg) {
  checks++;
  if (!cond) throw new Error(`ПРОВАЛ: ${msg}`);
}

async function waitFor(fn, what, timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = fn();
    if (v) return v;
    await sleep(25);
  }
  throw new Error(`Таймаут: ${what}`);
}

const lastMessage = () => mock.state.messages[mock.state.messages.length - 1];
const fieldPos = (docId, key) => getTemplate(docId).fields.findIndex((x) => x.key === key);

async function sendText(text, who = from) {
  const before = mock.state.outCount;
  mock.pushUpdate({ message: { message_id: 5000 + mock.state.nextUpdateId, from: who, chat, date: Math.floor(Date.now() / 1000), text } });
  await waitFor(() => mock.state.outCount > before, `ответ на «${text}»`);
}

async function click(data) {
  const before = mock.state.outCount;
  const m = lastMessage();
  mock.pushUpdate({
    callback_query: { id: `cq${cqN++}`, from, message: { message_id: m?.message_id || 1, chat }, data },
  });
  await waitFor(() => mock.state.outCount > before, `нажатие ${data}`);
}

async function pay(invoice, chargeId) {
  const before = mock.state.outCount;
  mock.pushUpdate({ pre_checkout_query: { id: `pcq_${chargeId}`, from, currency: invoice.currency, total_amount: invoice.prices[0].amount, invoice_payload: invoice.payload } });
  await waitFor(() => mock.state.preCheckout.some((p) => p.pre_checkout_query_id === `pcq_${chargeId}` && p.ok === true), 'pre-checkout ok');
  const b2 = mock.state.outCount;
  mock.pushUpdate({
    message: {
      message_id: 9000 + mock.state.nextUpdateId,
      from,
      chat,
      date: Math.floor(Date.now() / 1000),
      successful_payment: {
        currency: invoice.currency,
        total_amount: invoice.prices[0].amount,
        invoice_payload: invoice.payload,
        telegram_payment_charge_id: chargeId,
        provider_payment_charge_id: '',
      },
    },
  });
  await waitFor(() => mock.state.outCount > b2, 'успешная оплата');
  void before;
}

async function fillDoc(docId, answers, onStep) {
  await click(`d:${docId}`);
  for (let i = 0; i < 90; i++) {
    const s = getActiveSession(chatId);
    if (!s) throw new Error('нет активной сессии');
    if (s.status === 'confirm') return s;
    if (s.status !== 'filling') throw new Error(`неожиданный статус: ${s.status}`);
    const f = getTemplate(s.doc_id).fields[s.step];
    if (onStep) await onStep(f, s);
    if (f.type === 'choice') await click(`a:${f.key}:${answers[f.key] ?? f.options[0].value}`);
    else if (answers[f.key] === undefined && f.required === false) await click('skip');
    else await sendText(answers[f.key] ?? 'тестове значення');
  }
  throw new Error('слишком много шагов');
}

function extractPdf(body) {
  const s = body.indexOf('%PDF');
  const e = body.lastIndexOf('%%EOF');
  if (s < 0 || e < 0) throw new Error('PDF не найден в теле запроса');
  return body.subarray(s, e + 5);
}

function extractZip(body) {
  const s = body.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const e = body.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (s < 0 || e < 0) throw new Error('ZIP не найден в теле запроса');
  const end = body.indexOf(Buffer.from('\r\n------'), e + 22);
  return body.subarray(s, end < 0 ? e + 22 : end);
}

async function pdfText(buf) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.map((it) => it.str).join(' '));
  }
  return { text: pages.join('\n').replace(/\s+/g, ' '), numPages: doc.numPages };
}

function docxText(buf) {
  const files = unzipSync(new Uint8Array(buf));
  const xml = strFromU8(files['word/document.xml']);
  return xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

function checkClean(text, name) {
  for (const bad of ['__BLANK__', 'undefined', 'NaN', 'null', '[object Object]']) {
    assert(!text.includes(bad), `${name}: найден запрещённый фрагмент «${bad}»`);
  }
}

async function grabDocs(name) {
  const start = mock.state.documents.length;
  await waitFor(() => mock.state.documents.length >= start + 2, `два файла для ${name}`);
  const docs = mock.state.documents.splice(start, 2);
  const pdf = extractPdf(docs[0].body);
  const docx = extractZip(docs[1].body);
  fs.writeFileSync(path.join(OUT, `${name}.pdf`), pdf);
  fs.writeFileSync(path.join(OUT, `${name}.docx`), docx);
  return { pdf, docx };
}

const hasMessage = (sub) => mock.state.messages.some((m) => (m.text || '').includes(sub));

try {
  // 1. Старт: сразу меню на украинском, без выбора страны
  await sendText('/start');
  assert(hasMessage('документи за 2 хвилини'), 'меню українською');
  assert(!hasMessage('Оберіть країну'), 'вибору країни більше немає');
  assert(getUser(chatId).free_left === 1, 'нараховано 1 безкоштовний документ');
  const menuMsg = mock.state.messages.filter((m) => m.reply_markup?.inline_keyboard).at(-1);
  assert(!menuMsg.reply_markup.inline_keyboard.flat().some((b) => (b.callback_data || '').startsWith('lang')), 'кнопки вибору країни немає');
  assert(getTemplate('raspiska') === null, 'російські шаблони недоступні');
  assert(getTemplate('raspiska-ua') !== null, 'українські шаблони доступні');

  const answersA = {
    city: 'Київ',
    date: 'сьогодні',
    landlord: 'Іваненко Іван Іванович',
    landlord_pass: 'серія КА, № 123456, виданий Шевченківським РВ ГУ ДМС у м. Києві 12.03.2015',
    landlord_addr: 'м. Київ, вул. Хрещатик, буд. 5, кв. 3',
    tenant: 'Петренко Петро Петрович',
    tenant_pass: 'серія ВВ, № 654321, виданий Личаківським РВ ГУ ДМС у м. Львові 01.02.2018',
    tenant_addr: 'м. Львів, вул. Січових Стрільців, буд. 7, кв. 11',
    address: 'м. Київ, вул. Січових Стрільців, буд. 10, кв. 25',
    area: '54',
    start_date: '01.01.2027',
    rent: '15000',
    pay_day: '10',
    deposit: '15000',
    property: 'диван, холодильник, 2 ключі',
    account: 'картка 4149 6000 1234 5678',
    extra: 'проживання з тваринами не допускається',
  };
  let s = await fillDoc('arenda-kvartiry-ua', answersA);
  assert(s.status === 'confirm', 'дійшли до перевірки');
  assert(lastMessage().text.includes('15 000 ₴'), 'сума показана на екрані перевірки');
  await click(`go:${s.id}`);
  let files = await grabDocs('arenda-kvartiry-ua');
  let p = await pdfText(files.pdf);
  let d = docxText(files.docx);
  checkClean(p.text, 'PDF оренди');
  checkClean(d, 'DOCX оренди');
  for (const needle of ['ДОГОВІР НАЙМУ ЖИТЛОВОГО ПРИМІЩЕННЯ', 'Іваненко Іван Іванович', 'Петренко Петро Петрович', 'п’ятнадцять тисяч', 'АКТ ПРИЙМАННЯ-ПЕРЕДАЧІ', 'Сформовано в Telegram-боті']) {
    assert(p.text.includes(needle), `PDF містить «${needle}»`);
    assert(d.includes(needle), `DOCX містить «${needle}»`);
  }
  assert(getUser(chatId).free_left === 0, 'безкоштовний документ списано');
  await click('sign');
  assert(lastMessage().text.includes('ca.diia.gov.ua'), 'інструкція щодо підписання показана');

  // 2. Перевірка вводу, «Назад», «Змінити», оплата
  let testedBadDate = false;
  let testedBack = false;
  const answersB = {
    city: 'Львів',
    date: '20.12.2026',
    landlord_type: 'tov',
    landlord: 'ТОВ «Ромашка»',
    landlord_code: '12345678',
    landlord_sign: 'Сидоренко Сидір Сидорович, на підставі Статуту',
    landlord_addr: 'м. Львів, вул. Городоцька, буд. 1',
    tenant_type: 'fop',
    tenant: 'ФОП Кузнєцов Олексій Петрович',
    tenant_code: '1234567890',
    tenant_addr: 'м. Львів, вул. Шевченка, буд. 7',
    address: 'м. Львів, вул. Городоцька, буд. 10, оф. 25',
    area: '120',
    purpose: 'під офіс',
    start_date: '01.02.2027',
    end_date: '31.01.2028',
    rent: '40000',
    pay_day: '10',
    deposit: '40000',
    extra: 'ремонт за рахунок орендаря',
  };
  s = await fillDoc('arenda-nezhilogo-ua', answersB, async (f) => {
    if (f.key === 'start_date' && !testedBadDate) {
      testedBadDate = true;
      await sendText('31.02.2027');
      assert(lastMessage().text.includes('Не зрозумів дату'), 'показана помилка дати');
      assert(getActiveSession(chatId).step === fieldPos('arenda-nezhilogo-ua', 'start_date'), 'залишились на тому ж кроці');
    }
    if (f.key === 'purpose' && !testedBack) {
      testedBack = true;
      await click('back');
      assert(getActiveSession(chatId).step === fieldPos('arenda-nezhilogo-ua', 'area'), '«Назад» повернув на попередній крок');
    }
  });
  assert(s.status === 'confirm', 'другий документ заповнено');

  await click('edit');
  await click('e:rent');
  assert(getActiveSession(chatId).edit_mode === 1, 'режим правки увімкнено');
  await sendText('150000');
  s = getActiveSession(chatId);
  assert(s.status === 'confirm' && s.answers.rent === 150000, 'відповідь змінено і повернено до перевірки');
  assert(lastMessage().text.includes('150 000 ₴'), 'нове значення на екрані');

  await click(`go:${s.id}`);
  await waitFor(() => mock.state.invoices.length === 1, 'рахунок надіслано');
  const inv = mock.state.invoices[0];
  assert(inv.currency === 'XTR' && inv.prices[0].amount === 120, 'рахунок у Stars на 120');
  assert(inv.payload === `doc:${s.id}`, 'payload рахунку вказує на заявку');
  assert(inv.description.includes('/terms'), 'у рахунку є згода з умовами');
  await pay(inv, 'charge_1');
  files = await grabDocs('arenda-nezhilogo-ua');
  p = await pdfText(files.pdf);
  d = docxText(files.docx);
  checkClean(p.text, 'PDF оренди нежитлового');
  checkClean(d, 'DOCX оренди нежитлового');
  for (const needle of ['ДОГОВІР ОРЕНДИ НЕЖИТЛОВОГО ПРИМІЩЕННЯ', 'ТОВ «Ромашка»', 'ФОП Кузнєцов Олексій Петрович', 'сто п’ятдесят тисяч']) {
    assert(p.text.includes(needle), `PDF містить «${needle}»`);
    assert(d.includes(needle), `DOCX містить «${needle}»`);
  }

  // 3. Повторна оплата того самого рахунку не видає документ двічі
  const docsBefore = mock.state.documents.length;
  const b3 = mock.state.outCount;
  mock.pushUpdate({
    message: {
      message_id: 9100,
      from,
      chat,
      date: Math.floor(Date.now() / 1000),
      successful_payment: { currency: 'XTR', total_amount: 120, invoice_payload: inv.payload, telegram_payment_charge_id: 'charge_1', provider_payment_charge_id: '' },
    },
  });
  await sleep(400);
  assert(mock.state.documents.length === docsBefore, 'дублікат платежу не створив документ');
  void b3;

  // 4. Безліміт
  await sendText('/pro');
  await click('buypro');
  const proInv = mock.state.invoices[1];
  assert(proInv.payload === 'pro:0' && proInv.prices[0].amount === 390, 'рахунок безліміту');
  await pay(proInv, 'charge_2');
  assert(getUser(chatId).pro_until > Date.now(), 'безліміт активовано');
  assert(lastMessage().text.includes('Безліміт підключено'), 'повідомлення про підключення');

  // 5. Статистика адміністратора
  const admin = { id: 999, first_name: 'Адмін', username: 'admin' };
  const b5 = mock.state.outCount;
  mock.pushUpdate({ message: { message_id: 9600, from: admin, chat: { id: 999, type: 'private' }, date: Math.floor(Date.now() / 1000), text: '/stats' } });
  await waitFor(() => mock.state.outCount > b5, 'статистика');
  assert(lastMessage().text.includes('Виручка: 510 ⭐'), `статистика: ${lastMessage().text}`);

  // 6. Скасування
  await click('d:arenda-kvartiry-ua');
  await click('cancel');
  assert(getActiveSession(chatId) === null, 'сесію закрито після скасування');

  // 7. Пряме посилання відкриває потрібний документ, російський — недоступний
  await sendText('/start doc_raspiska-ua');
  const deep = getActiveSession(chatId);
  assert(deep && deep.doc_id === 'raspiska-ua' && deep.status === 'filling', 'deep-link відкрив розписку');
  await click('cancel');
  await sendText('/start doc_raspiska');
  assert(lastMessage().text.includes('більше недоступний'), 'російський документ недоступний');
  await click('d:raspiska');
  assert(lastMessage().text.includes('більше недоступний'), 'російська кнопка документа недоступна');

  // 8. Інлайн-режим
  mock.pushUpdate({ inline_query: { id: 'iq1', from, query: 'договір', offset: '' } });
  await waitFor(() => mock.state.calls.some((c) => c.method === 'answerInlineQuery' && c.payload.inline_query_id === 'iq1'), 'відповідь на інлайн-запит');
  const iq = mock.state.calls.find((c) => c.method === 'answerInlineQuery');
  const card = iq.payload.results[0];
  assert(card.reply_markup.inline_keyboard[0][0].url.includes('ref_1001'), 'у картці реферальне посилання');
  assert(card.input_message_content.message_text.includes('безкоштовно'), 'у картці є умова про безкоштовні документи');

  // 9. Адмін-панель, налаштування і промокоди
  useChat(3003, 'Звичайний');
  await sendText('/admin');
  assert(lastMessage().text.includes('лише адміністратору'), 'звичайному користувачу адмінка недоступна');

  useChat(999, 'Адмін');
  await sendText('/admin');
  assert(lastMessage().text.includes('Адмін-панель'), 'адмінка відкрита');
  await click('adm:stats');
  assert(lastMessage().text.includes('Користувачів'), 'статистика показана');
  assert(!lastMessage().text.includes('Страна'), 'у статистиці немає країн');
  await click('adm:top');
  assert(lastMessage().text.includes('Топ документів'), 'топ документів показано');

  await click('adm:users');
  await click('adm:find');
  await sendText('1001');
  assert(lastMessage().text.includes('Безкоштовних документів'), 'картку користувача відкрито');

  const freeBefore = getUser(1001).free_left;
  await click('adm:grant:1001:5');
  assert(getUser(1001).free_left === freeBefore + 5, 'нараховано 5 безкоштовних документів');
  await click('adm:grantq:1001');
  await sendText('3');
  assert(getUser(1001).free_left === freeBefore + 8, 'нараховано 3 документи своїм числом');
  await click('adm:pro:1001:7');
  assert(getUser(1001).pro_until > Date.now(), 'видано безліміт на 7 днів');
  await click('adm:unpro:1001');
  assert(getUser(1001).pro_until === 0, 'безліміт знято');
  await click('adm:biz:1001:30');
  assert(getUser(1001).biz_until > Date.now(), 'видано тариф «Бізнес» на 30 днів');
  await click('adm:unbiz:1001');
  assert(getUser(1001).biz_until === 0, 'тариф «Бізнес» знято');
  await click('adm:block:1001');
  assert(getUser(1001).blocked === 1, 'користувача заблоковано');
  await click('adm:block:1001');
  assert(getUser(1001).blocked === 0, 'користувача розблоковано');
  await click('adm:zero:1001');
  assert(getUser(1001).free_left === 0, 'безкоштовні документи обнулено');

  await click('adm:menu');
  await click('adm:set');
  assert(lastMessage().text.includes('Ціна документа: 120 ⭐'), 'налаштування показано');
  await click('adm:sk:price_doc');
  await sendText('60');
  assert(lastMessage().text.includes('Ціна документа: 60 ⭐'), 'ціну документа змінено');

  await click('adm:promo');
  await click('adm:pnew');
  await sendText('TESTCODE');
  await click('adm:pk:docs');
  await sendText('3');
  await sendText('2');
  assert(lastMessage().text.includes('TESTCODE'), 'промокод створено');

  await click('adm:bcast');
  await click('adm:bc:all');
  await sendText('Тестова розсилка');
  await click('adm:bsend');
  await waitFor(() => hasMessage('Розсилку відправлено'), 'звіт про розсилку');
  assert(hasMessage('Розсилку відправлено'), 'розсилку відправлено');

  await click('adm:pay');
  const docsBeforeCsv = mock.state.documents.length;
  await click('adm:csv');
  await waitFor(() => mock.state.documents.length > docsBeforeCsv, 'CSV надіслано');
  await click('adm:refund');
  await sendText('charge_1');
  assert(lastMessage().text.includes('Повернення оформлено'), 'повернення оформлено');
  assert(getPayment('charge_1').refunded === 1, 'платіж позначено поверненим');

  useChat(3003, 'Звичайний');
  const base3003 = getUser(3003).free_left;
  await sendText('/promo TESTCODE');
  assert(lastMessage().text.includes('Промокод активовано'), 'промокод активовано');
  assert(getUser(3003).free_left === base3003 + 3, 'нараховано 3 документи за промокодом');
  await sendText('/promo TESTCODE');
  assert(lastMessage().text.includes('вже використав'), 'повторне використання заборонено');

  useChat(4004, 'Новий');
  await sendText('/start promo_TESTCODE');
  assert(hasMessage('Промокод активовано'), 'промокод за посиланням активовано');
  useChat(5005, 'Ліміт');
  await sendText('/promo TESTCODE');
  assert(lastMessage().text.includes('Строк дії промокоду минув'), 'ліміт використань промокоду працює');

  const raspiska = {
    city: 'Київ',
    date: 'сьогодні',
    author: 'Іваненко Іван Іванович',
    author_pass: 'серія КА, № 123456, виданий Шевченківським РВ ГУ ДМС у м. Києві 12.03.2015',
    author_addr: 'м. Київ, вул. Хрещатик, буд. 1',
    giver: 'Петренко Петро Петрович',
    amount: '1000',
  };
  useChat(1001, 'Тест');
  const invoicesBefore = mock.state.invoices.length;
  const sPrice = await fillDoc('raspiska-ua', raspiska);
  await click('go:' + sPrice.id);
  await waitFor(() => mock.state.invoices.length === invoicesBefore + 1, 'рахунок за новою ціною');
  assert(mock.state.invoices.at(-1).prices[0].amount === 60, 'рахунок виставлено за новою ціною');

  useChat(999, 'Адмін');
  const docsAdm = mock.state.documents.length;
  const sAdm = await fillDoc('raspiska-ua', raspiska);
  assert(lastMessage().text.includes('безліміт назавжди'), 'адміну показано вічний безліміт');
  await click('go:' + sAdm.id);
  await waitFor(() => mock.state.documents.length >= docsAdm + 2, 'адмін отримав документ');
  assert(mock.state.invoices.length === invoicesBefore + 1, 'адміну рахунок не виставляється');

  // 10. Документи для вчителів і бухгалтерів
  useChat(6006, 'Вчитель');
  const sVac = await fillDoc('zayava-pro-vidpustku-ua', {
    employer: 'Директору ЗЗСО «Школа № 1» Іваненку І.І.',
    applicant: 'Петренко Марія Сергіївна',
    vacation_type: 'annual',
    start_date: '01.07.2026',
    end_date: '14.07.2026',
    date: '20.06.2026',
  });
  assert(sVac.status === 'confirm', 'заяву на відпустку заповнено');
  await click('go:' + sVac.id);
  files = await grabDocs('zayava-pro-vidpustku-ua');
  p = await pdfText(files.pdf);
  d = docxText(files.docx);
  checkClean(p.text, 'PDF заяви на відпустку');
  checkClean(d, 'DOCX заяви на відпустку');
  for (const needle of ['ЗАЯВА', 'щорічну основну оплачувану відпустку', '14 календарних днів', 'Петренко Марія Сергіївна']) {
    assert(p.text.includes(needle), `PDF містить «${needle}»`);
    assert(d.includes(needle), `DOCX містить «${needle}»`);
  }

  useChat(7007, 'Бухгалтер');
  const sAct = await fillDoc('akt-nadanykh-poslug-ua', {
    city: 'Київ',
    date: 'сьогодні',
    basis: 'договір про надання послуг № 5 від 10.01.2026',
    executor: 'ФОП Іваненко Іван Іванович',
    customer: 'ТОВ «Ромашка»',
    period: 'за березень 2026 року',
    services: 'ведення бухгалтерського обліку',
    amount: '12000',
  });
  assert(sAct.status === 'confirm', 'акт наданих послуг заповнено');
  await click('go:' + sAct.id);
  files = await grabDocs('akt-nadanykh-poslug-ua');
  p = await pdfText(files.pdf);
  d = docxText(files.docx);
  checkClean(p.text, 'PDF акту');
  checkClean(d, 'DOCX акту');
  for (const needle of ['АКТ НАДАНИХ ПОСЛУГ', 'ФОП Іваненко Іван Іванович', '12 000 (дванадцять тисяч) гривень']) {
    assert(p.text.includes(needle), `PDF містить «${needle}»`);
    assert(d.includes(needle), `DOCX містить «${needle}»`);
  }

  // 11. Тариф «Бізнес»: посилання, покупка і документи без підпису бота
  useChat(9010, 'Новий бухгалтер');
  await sendText('/start biz');
  assert(lastMessage().text.includes('Бізнес'), 'за посиланням ?start=biz відкрито екран тарифів');
  assert(lastMessage().reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'buybiz'), 'є кнопка покупки «Бізнес»');

  useChat(9009, 'Бухгалтер');
  await sendText('/pro');
  assert(lastMessage().text.includes('Бізнес'), 'тариф «Бізнес» показано');
  await click('buybiz');
  const bizInv = mock.state.invoices.at(-1);
  assert(bizInv.payload === 'biz:0' && bizInv.prices[0].amount === 299, 'рахунок тарифу «Бізнес»');
  await pay(bizInv, 'charge_biz');
  assert(getUser(9009).biz_until > Date.now(), 'тариф «Бізнес» активовано');
  const sBiz = await fillDoc('raspiska-ua', raspiska);
  await click('go:' + sBiz.id);
  files = await grabDocs('raspiska-biz');
  p = await pdfText(files.pdf);
  d = docxText(files.docx);
  assert(!p.text.includes('Сформовано'), 'PDF без підпису бота');
  assert(!d.includes('Сформовано'), 'DOCX без підпису бота');

  // 12. Підтримка: /support і /paysupport передають звернення адміністратору
  useChat(8008, 'Клієнт');
  await sendText('/paysupport');
  assert(lastMessage().text.includes('Підтримка'), '/paysupport відповідає');
  const msgsBefore = mock.state.messages.length;
  await sendText('Документ не прийшов, поверніть оплату');
  assert(lastMessage().text.includes('передано в підтримку'), 'клієнт отримав підтвердження');
  const toAdmin = mock.state.messages.slice(msgsBefore).find((m) => m.chat.id === 999 && (m.text || '').includes('Документ не прийшов'));
  assert(toAdmin, 'звернення дійшло адміністратору');

  console.log(`OK — проверок пройдено: ${checks}`);
  console.log(`Файлы: ${OUT}`);
} catch (e) {
  console.error(e.message);
  console.error('Последнее сообщение:', lastMessage()?.text?.slice(0, 400));
  process.exitCode = 1;
} finally {
  bot.stop();
  await mock.close();
  process.exit(process.exitCode || 0);
}
