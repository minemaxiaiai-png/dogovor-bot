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
    else await sendText(answers[f.key] ?? 'тестовое значение');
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
  return body.subarray(s, e + 22);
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

try {
  // 1. Старт и бесплатный документ
  await sendText('/start');
  assert(mock.state.messages.some((m) => m.reply_markup?.inline_keyboard?.length > 0), 'выбор страны показан');
  assert(getUser(chatId).free_left === 1, 'начислен 1 бесплатный документ');
  await click('lang:ru');
  assert(getUser(chatId).lang === 'ru', 'выбран русский язык');

  const answersA = {
    city: 'Москва',
    date: 'сегодня',
    landlord: 'Иванов Иван Иванович',
    landlord_pass: 'серия 45 12, № 345678, выдан ОВД Пресненского р-на г. Москвы 12.03.2015, код 770-001',
    landlord_addr: 'г. Москва, ул. Арбат, д. 5, кв. 3',
    tenant: 'Петров Пётр Петрович',
    tenant_pass: 'серия 40 15, № 987654, выдан ОВД Кировского р-на г. Казани 01.02.2018, код 160-002',
    tenant_addr: 'г. Казань, ул. Баумана, д. 7, кв. 11',
    address: 'г. Москва, ул. Ленина, д. 10, кв. 25',
    area: '54',
    start_date: '01.01.2027',
    rent: '45000',
    pay_day: '10',
    deposit: '45000',
    property: 'диван, холодильник, стиральная машина, 2 ключа',
    account: 'карта 2200 7004 1234 5678',
    extra: 'проживание с животными не допускается',
  };
  let s = await fillDoc('arenda-kvartiry', answersA);
  assert(s.status === 'confirm', 'дошли до проверки');
  assert(lastMessage().text.includes('45 000 ₽'), 'сумма показана на экране проверки');
  await click(`go:${s.id}`);
  let files = await grabDocs('arenda-kvartiry');
  let p = await pdfText(files.pdf);
  let d = docxText(files.docx);
  checkClean(p.text, 'PDF аренды');
  checkClean(d, 'DOCX аренды');
  for (const needle of ['ДОГОВОР НАЙМА ЖИЛОГО ПОМЕЩЕНИЯ', 'Иванов Иван Иванович', 'Петров Пётр Петрович', 'сорок пять тысяч', 'АКТ ПРИЁМА-ПЕРЕДАЧИ']) {
    assert(p.text.includes(needle), `PDF содержит «${needle}»`);
    assert(d.includes(needle), `DOCX содержит «${needle}»`);
  }
  assert(p.numPages >= 3, `PDF занимает ${p.numPages} стр.`);
  assert(getUser(chatId).free_left === 0, 'бесплатный документ списан');

  // 2. Проверка ввода, «Назад», «Изменить», оплата
  let testedBadDate = false;
  let testedBack = false;
  const answersB = {
    city: 'Казань',
    date: '20.12.2026',
    landlord_type: 'org',
    landlord: 'ООО «Ромашка»',
    landlord_inn: '7707083893',
    landlord_ogrn: '1027700132195',
    landlord_sign: 'Сидоров Сидор Сидорович, на основании Устава',
    landlord_addr: 'г. Москва, ул. Тверская, д. 1',
    tenant_type: 'ip',
    tenant: 'ИП Кузнецов Алексей Петрович',
    tenant_inn: '165500123456',
    tenant_addr: 'г. Казань, ул. Чистопольская, д. 15',
    address: 'г. Казань, ул. Баумана, д. 20, оф. 5',
    area: '120',
    purpose: 'под офис',
    start_date: '01.01.2027',
    end_date: '31.12.2027',
    rent: '120000',
    pay_day: '5',
    vat: 'none',
    deposit: '120000',
    extra: 'косметический ремонт за счёт арендатора',
  };
  s = await fillDoc('arenda-nezhilogo', answersB, async (f) => {
    if (f.key === 'date' && !testedBadDate) {
      testedBadDate = true;
      await sendText('31.02.2027');
      assert(lastMessage().text.includes('Не понял дату'), 'показана ошибка даты');
      assert(getActiveSession(chatId).step === fieldPos('arenda-nezhilogo', 'date'), 'остались на том же шаге');
    }
    if (f.key === 'purpose' && !testedBack) {
      testedBack = true;
      await click('back');
      assert(getActiveSession(chatId).step === fieldPos('arenda-nezhilogo', 'area'), '«Назад» вернул на предыдущий шаг');
    }
  });
  assert(s.status === 'confirm', 'второй документ заполнен');

  await click('edit');
  await click('e:rent');
  assert(getActiveSession(chatId).edit_mode === 1, 'режим правки включён');
  await sendText('150000');
  s = getActiveSession(chatId);
  assert(s.status === 'confirm' && s.answers.rent === 150000, 'ответ изменён и возврат к проверке');
  assert(lastMessage().text.includes('150 000 ₽'), 'новое значение на экране');

  await click(`go:${s.id}`);
  await waitFor(() => mock.state.invoices.length === 1, 'счёт отправлен');
  const inv = mock.state.invoices[0];
  assert(inv.currency === 'XTR' && inv.prices[0].amount === 120, 'счёт в Stars на 120');
  assert(inv.payload === `doc:${s.id}`, 'payload счёта указывает на заявку');
  await pay(inv, 'charge_1');
  files = await grabDocs('arenda-nezhilogo');
  p = await pdfText(files.pdf);
  d = docxText(files.docx);
  checkClean(p.text, 'PDF аренды нежилого');
  checkClean(d, 'DOCX аренды нежилого');
  for (const needle of ['ДОГОВОР АРЕНДЫ НЕЖИЛОГО ПОМЕЩЕНИЯ', 'ООО «Ромашка»', 'ИП Кузнецов Алексей Петрович', 'НДС не облагается', 'сто пятьдесят тысяч']) {
    assert(p.text.includes(needle), `PDF содержит «${needle}»`);
    assert(d.includes(needle), `DOCX содержит «${needle}»`);
  }

  // 3. Повторная оплата того же счёта не выдаёт документ дважды
  const docsBefore = mock.state.documents.length;
  const b3 = mock.state.outCount;
  mock.pushUpdate({
    message: {
      message_id: 9500,
      from,
      chat,
      date: Math.floor(Date.now() / 1000),
      successful_payment: { currency: 'XTR', total_amount: 120, invoice_payload: inv.payload, telegram_payment_charge_id: 'charge_1', provider_payment_charge_id: '' },
    },
  });
  await sleep(400);
  assert(mock.state.documents.length === docsBefore, 'дубликат платежа не создал документ');
  void b3;

  // 4. Безлимит
  await sendText('/pro');
  await click('buypro');
  const proInv = mock.state.invoices[1];
  assert(proInv.payload === 'pro:0' && proInv.prices[0].amount === 390, 'счёт безлимита');
  await pay(proInv, 'charge_2');
  assert(getUser(chatId).pro_until > Date.now(), 'безлимит активирован');
  assert(lastMessage().text.includes('Безлимит подключён'), 'сообщение о подключении');

  // 5. Статистика администратора
  const admin = { id: 999, first_name: 'Админ', username: 'admin' };
  const b5 = mock.state.outCount;
  mock.pushUpdate({ message: { message_id: 9600, from: admin, chat: { id: 999, type: 'private' }, date: Math.floor(Date.now() / 1000), text: '/stats' } });
  await waitFor(() => mock.state.outCount > b5, 'статистика');
  assert(lastMessage().text.includes('Выручка: 510 ⭐'), `статистика: ${lastMessage().text}`);

  // 6. Отмена
  await click('d:arenda-kvartiry');
  await click('cancel');
  assert(getActiveSession(chatId) === null, 'сессия закрыта после отмены');

  // 7. Прямая ссылка с сайта сразу открывает нужный документ
  await sendText('/start doc_raspiska');
  const deep = getActiveSession(chatId);
  assert(deep && deep.doc_id === 'raspiska' && deep.status === 'filling', 'deep-link открыл расписку');
  await click('cancel');

  // 8. Инлайн-режим: карточка с реферальной ссылкой
  mock.pushUpdate({ inline_query: { id: 'iq1', from, query: 'договор', offset: '' } });
  await waitFor(() => mock.state.calls.some((c) => c.method === 'answerInlineQuery' && c.payload.inline_query_id === 'iq1'), 'ответ на инлайн-запрос');
  const iq = mock.state.calls.find((c) => c.method === 'answerInlineQuery');
  const card = iq.payload.results[0];
  assert(card.reply_markup.inline_keyboard[0][0].url.includes('ref_1001'), 'в карточке реферальная ссылка');
  assert(card.input_message_content.message_text.includes('бесплатно'), 'в карточке есть условие про бесплатные документы');

  // 9. Украина: выбор страны и документ по праву Украины
  useChat(2002, 'Тест UA');
  await sendText('/start');
  assert(lastMessage().text.includes('Оберіть країну'), 'новому пользователю показан выбор страны');
  await click('lang:ua');
  assert(getUser(2002).lang === 'ua', 'украинский язык сохранён');
  const uaAnswers = {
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
  const sUa = await fillDoc('arenda-kvartiry-ua', uaAnswers);
  assert(sUa.status === 'confirm', 'украинский документ заполнен');
  await click(`go:${sUa.id}`);
  files = await grabDocs('arenda-kvartiry-ua');
  p = await pdfText(files.pdf);
  d = docxText(files.docx);
  checkClean(p.text, 'PDF оренди');
  checkClean(d, 'DOCX оренди');
  for (const needle of ['ДОГОВІР НАЙМУ ЖИТЛОВОГО ПРИМІЩЕННЯ', 'Іваненко Іван Іванович', 'п’ятнадцять тисяч', 'АКТ ПРИЙМАННЯ-ПЕРЕДАЧІ', 'Сформовано в Telegram-боті']) {
    assert(p.text.includes(needle), `PDF содержит «${needle}»`);
    assert(d.includes(needle), `DOCX содержит «${needle}»`);
  }
  await click('sign');
  assert(lastMessage().text.includes('ca.diia.gov.ua'), 'инструкция по подписанию показана');

  // 10. Админ-панель, настройки и промокоды
  const hasMessage = (sub) => mock.state.messages.some((m) => (m.text || '').includes(sub));
  useChat(3003, 'Обычный');
  await sendText('/admin');
  assert(lastMessage().text.includes('только администратору'), 'обычному пользователю админка недоступна');

  useChat(999, 'Админ');
  await sendText('/admin');
  assert(lastMessage().text.includes('Админ-панель'), 'админка открыта');
  assert(lastMessage().reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'adm:stats'), 'в меню есть статистика');

  await click('adm:stats');
  assert(lastMessage().text.includes('Пользователей'), 'статистика показана');
  await click('adm:top');
  assert(lastMessage().text.includes('Топ документов'), 'топ документов показан');

  await click('adm:users');
  await click('adm:find');
  await sendText('1001');
  assert(lastMessage().text.includes('Бесплатных документов'), 'карточка пользователя открыта');

  const freeBefore = getUser(1001).free_left;
  await click('adm:grant:1001:5');
  assert(getUser(1001).free_left === freeBefore + 5, 'начислено 5 бесплатных документов');
  await click('adm:grantq:1001');
  await sendText('3');
  assert(getUser(1001).free_left === freeBefore + 8, 'начислено 3 документа своим числом');
  await click('adm:pro:1001:7');
  assert(getUser(1001).pro_until > Date.now(), 'выдан безлимит на 7 дней');
  await click('adm:unpro:1001');
  assert(getUser(1001).pro_until === 0, 'безлимит снят');
  await click('adm:biz:1001:30');
  assert(getUser(1001).biz_until > Date.now(), 'выдан тариф «Бизнес» на 30 дней');
  await click('adm:unbiz:1001');
  assert(getUser(1001).biz_until === 0, 'тариф «Бизнес» снят');
  await click('adm:block:1001');
  assert(getUser(1001).blocked === 1, 'пользователь заблокирован');
  await click('adm:block:1001');
  assert(getUser(1001).blocked === 0, 'пользователь разблокирован');
  await click('adm:zero:1001');
  assert(getUser(1001).free_left === 0, 'бесплатные документы обнулены');

  await click('adm:menu');
  await click('adm:set');
  assert(lastMessage().text.includes('Цена документа: 120 ⭐'), 'настройки показаны');
  await click('adm:sk:price_doc');
  await sendText('60');
  assert(lastMessage().text.includes('Цена документа: 60 ⭐'), 'цена документа изменена');

  await click('adm:promo');
  await click('adm:pnew');
  await sendText('TESTCODE');
  await click('adm:pk:docs');
  await sendText('3');
  await sendText('2');
  assert(lastMessage().text.includes('TESTCODE'), 'промокод создан');

  await click('adm:bcast');
  await click('adm:bc:all');
  await sendText('Тестовая рассылка');
  await click('adm:bsend');
  await waitFor(() => hasMessage('Рассылка отправлена'), 'отчёт о рассылке');
  assert(hasMessage('Рассылка отправлена'), 'рассылка отправлена');

  await click('adm:pay');
  const docsBeforeCsv = mock.state.documents.length;
  await click('adm:csv');
  await waitFor(() => mock.state.documents.length > docsBeforeCsv, 'CSV отправлен');
  await click('adm:refund');
  await sendText('charge_1');
  assert(lastMessage().text.includes('Возврат оформлен'), 'возврат оформлен');
  assert(getPayment('charge_1').refunded === 1, 'платёж помечен возвращённым');

  useChat(3003, 'Обычный');
  const base3003 = getUser(3003).free_left;
  await sendText('/promo TESTCODE');
  assert(lastMessage().text.includes('Промокод активирован'), 'промокод активирован');
  assert(getUser(3003).free_left === base3003 + 3, 'начислено 3 документа по промокоду');
  await sendText('/promo TESTCODE');
  assert(lastMessage().text.includes('уже использовал'), 'повторное использование запрещено');

  useChat(4004, 'Новый');
  await sendText('/start promo_TESTCODE');
  assert(hasMessage('Промокод активирован'), 'промокод по ссылке активирован');
  useChat(5005, 'Лимит');
  await sendText('/promo TESTCODE');
  assert(lastMessage().text.includes('истёк'), 'лимит использований промокода работает');

  const raspiska = {
    city: 'Москва',
    date: 'сегодня',
    author: 'Иванов Иван Иванович',
    author_pass: 'серия 45 12, № 345678',
    author_addr: 'г. Москва, ул. Ленина, д. 1',
    giver: 'Петров Пётр Петрович',
    amount: '1000',
  };
  useChat(1001, 'Тест');
  const invoicesBefore = mock.state.invoices.length;
  const sPrice = await fillDoc('raspiska', raspiska);
  await click('go:' + sPrice.id);
  await waitFor(() => mock.state.invoices.length === invoicesBefore + 1, 'счёт по новой цене');
  assert(mock.state.invoices.at(-1).prices[0].amount === 60, 'счёт выставлен по новой цене');

  useChat(999, 'Админ');
  const docsAdm = mock.state.documents.length;
  const sAdm = await fillDoc('raspiska', raspiska);
  assert(lastMessage().text.includes('безлимит навсегда'), 'админу показан вечный безлимит');
  await click('go:' + sAdm.id);
  await waitFor(() => mock.state.documents.length >= docsAdm + 2, 'админ получил документ');
  assert(mock.state.invoices.length === invoicesBefore + 1, 'админу счёт не выставляется');

  // 11. Документы для учителей и бухгалтеров
  useChat(6006, 'Учитель');
  const sVac = await fillDoc('zayavlenie-o-predostavlenii-otpuska', {
    employer: 'Директору ГБОУ «Школа № 1» Иванову И.И.',
    applicant: 'Петрова Мария Сергеевна',
    vacation_type: 'annual',
    start_date: '01.07.2026',
    end_date: '14.07.2026',
    date: '20.06.2026',
  });
  assert(sVac.status === 'confirm', 'заявление на отпуск заполнено');
  await click('go:' + sVac.id);
  files = await grabDocs('zayavlenie-na-otpusk');
  p = await pdfText(files.pdf);
  d = docxText(files.docx);
  checkClean(p.text, 'PDF заявления на отпуск');
  checkClean(d, 'DOCX заявления на отпуск');
  for (const needle of ['ЗАЯВЛЕНИЕ', 'ежегодный оплачиваемый отпуск', '14 календарных дней', 'Петрова Мария Сергеевна']) {
    assert(p.text.includes(needle), `PDF содержит «${needle}»`);
    assert(d.includes(needle), `DOCX содержит «${needle}»`);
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
    assert(p.text.includes(needle), `PDF содержит «${needle}»`);
    assert(d.includes(needle), `DOCX содержит «${needle}»`);
  }

  // 12. Тариф «Бизнес»: покупка и документы без подписи бота
  useChat(9010, 'Новый бухгалтер');
  await sendText('/start biz');
  assert(lastMessage().text.includes('Оберіть країну'), 'новому клиенту по ссылке ?start=biz показан выбор страны');
  await click('lang:ua');
  assert(lastMessage().text.includes('Бізнес'), 'после выбора страны открыт экран тарифов');
  assert(lastMessage().reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'buybiz'), 'есть кнопка покупки «Бизнес»');

  useChat(9009, 'Бухгалтер');
  await sendText('/start');
  await click('lang:ru');
  await sendText('/pro');
  assert(lastMessage().text.includes('Бизнес'), 'тариф «Бизнес» показан');
  await click('buybiz');
  const bizInv = mock.state.invoices.at(-1);
  assert(bizInv.payload === 'biz:0' && bizInv.prices[0].amount === 299, 'счёт тарифа «Бизнес»');
  await pay(bizInv, 'charge_biz');
  assert(getUser(9009).biz_until > Date.now(), 'тариф «Бизнес» активирован');
  const sBiz = await fillDoc('raspiska', raspiska);
  await click('go:' + sBiz.id);
  files = await grabDocs('raspiska-biz');
  p = await pdfText(files.pdf);
  d = docxText(files.docx);
  assert(!p.text.includes('Сформировано'), 'PDF без подписи бота');
  assert(!d.includes('Сформировано'), 'DOCX без подписи бота');

  // 13. Поддержка: /support и /paysupport передают обращение администратору
  useChat(8008, 'Клиент');
  await sendText('/paysupport');
  assert(lastMessage().text.includes('Поддержка'), '/paysupport отвечает');
  const msgsBefore = mock.state.messages.length;
  await sendText('Документ не пришёл, верните оплату');
  assert(lastMessage().text.includes('передано в поддержку'), 'клиент получил подтверждение');
  const toAdmin = mock.state.messages.slice(msgsBefore).find((m) => m.chat.id === 999 && (m.text || '').includes('Документ не пришёл'));
  assert(toAdmin, 'обращение дошло администратору');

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
