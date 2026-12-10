import { config } from './config.js';
import { templates, getTemplate } from './templates/index.js';
import {
  activeUserIds,
  addEvent,
  countEvents,
  createSession,
  ensureUser,
  getActiveSession,
  getSession,
  getUser,
  isPro,
  recordPayment,
  stats,
  updateSession,
  updateUser,
} from './store.js';
import { escapeHtml, groupDigits, normalizeInn, parseDate, parseMoney, parseNumber, plural } from './format.js';
import { finalize } from './tpl.js';
import { toTelegram } from './doc-model.js';
import { renderPdf } from './pdf.js';
import { renderDocx } from './docx.js';

let tg = null;
let botUsername = '';
let botName = '';

const esc = escapeHtml;
const btn = (text, data) => ({ text, callback_data: data });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function init(telegram) {
  tg = telegram;
}

export async function setup() {
  const me = await tg.getMe();
  botUsername = me.username || '';
  botName = me.first_name || config.brand;
  console.log(`Бот запущен: @${botUsername} (${botName})`);
  try {
    await tg.call('setMySettings', { supports_inline_queries: true, inline_query_placeholder: 'Поделиться ботом' });
  } catch (e) {
    console.error('[inline] не удалось включить инлайн-режим:', e.message);
  }
  await tg.setMyCommands([
    { command: 'start', description: 'Главное меню' },
    { command: 'menu', description: 'Список документов' },
    { command: 'pro', description: 'Тарифы' },
    { command: 'ref', description: 'Пригласить друга' },
    { command: 'help', description: 'Помощь' },
    { command: 'terms', description: 'Условия использования' },
  ]);
}

const label = (f, v) => (typeof f.label === 'function' ? f.label(v) : f.label);
const hint = (f, v) => (typeof f.hint === 'function' ? f.hint(v) : f.hint);
const visible = (doc, v) => doc.fields.map((f, i) => ({ f, i })).filter(({ f }) => !f.when || f.when(v));
const nextPos = (doc, v, pos) => {
  const n = visible(doc, v).find((x) => x.i > pos);
  return n ? n.i : -1;
};
const prevPos = (doc, v, pos) => {
  const p = [...visible(doc, v)].reverse().find((x) => x.i < pos);
  return p ? p.i : -1;
};
const stepNumber = (doc, v, pos) => visible(doc, v).findIndex((x) => x.i === pos) + 1;

function display(f, value) {
  if (value === undefined || value === null || value === '') return '—';
  if (f.type === 'choice') return f.options.find((o) => o.value === value)?.label ?? String(value);
  if (f.type === 'money') return `${groupDigits(value)} ₽`;
  return String(value);
}

function shareButton(chatId) {
  const link = `https://t.me/${botUsername}?start=ref_${chatId}`;
  const text = 'Собрал договор за 2 минуты в боте — PDF и DOCX сразу в чат. Первый документ бесплатно:';
  return { text: '📣 Рассказать друзьям', url: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}` };
}

function freeDocsLine() {
  const n = config.freeDocs;
  return `🎁 ${n === 1 ? 'Первый документ' : `Первые ${n} документа`} — бесплатно.`;
}

function mainMenuKeyboard(chatId) {
  const rows = [];
  for (let i = 0; i < templates.length; i += 2) {
    const row = [btn(templates[i].short, `d:${templates[i].id}`)];
    if (templates[i + 1]) row.push(btn(templates[i + 1].short, `d:${templates[i + 1].id}`));
    rows.push(row);
  }
  rows.push([btn('⭐ Безлимит на месяц', 'pro'), btn('❓ Помощь', 'help')]);
  rows.push([shareButton(chatId)]);
  return { inline_keyboard: rows };
}

function menuText() {
  return (
    `<b>${esc(botName)}</b> — документы за 2 минуты\n\n` +
    'Выберите документ: я задам несколько вопросов и пришлю готовый PDF и DOCX, которые можно сразу подписать.\n\n' +
    freeDocsLine()
  );
}

function helpText() {
  return (
    '<b>Как пользоваться</b>\n' +
    '1. Выберите документ в меню.\n' +
    '2. Отвечайте на вопросы — кнопка «◀️ Назад» вернёт на шаг назад.\n' +
    '3. Проверьте данные и получите PDF и DOCX.\n\n' +
    `<b>Оплата</b>\n📄 Один документ — ${config.priceDoc} ⭐\n♾ Безлимит на ${config.proDays} дней — ${config.pricePro} ⭐\n\n` +
    `${freeDocsLine()}\n\n` +
    'Шаблоны носят информационный характер и не являются юридической консультацией. Перед подписанием проверьте документ под свою ситуацию.' +
    (config.support ? `\n\nПоддержка: ${esc(config.support)}` : '')
  );
}

function termsText() {
  return (
    '<b>Условия использования</b>\n\n' +
    '1. Сервис формирует документы по шаблонам на основании ответов пользователя. Сервис не оказывает юридических услуг и не несёт ответственности за последствия использования документов.\n' +
    '2. Оплата производится через Telegram Stars. Доступ к документу предоставляется сразу после оплаты.\n' +
    '3. Если документ не сформировался или пришёл с ошибкой, напишите в поддержку — оплата возвращается полностью.\n' +
    '4. Ответы пользователя используются только для формирования документа и не передаются третьим лицам.' +
    (config.support ? `\n\nПоддержка: ${esc(config.support)}` : '')
  );
}

function proText(user) {
  const status = isPro(user)
    ? `✅ Безлимит активен до ${new Date(user.pro_until).toLocaleDateString('ru-RU')}`
    : `Бесплатных документов осталось: ${user.free_left}`;
  return (
    '<b>Тарифы</b>\n\n' +
    `📄 Один документ — ${config.priceDoc} ⭐\n` +
    `♾ Безлимит на ${config.proDays} дней — ${config.pricePro} ⭐ (все документы без ограничений)\n\n` +
    status
  );
}

function refText(user) {
  return (
    '<b>Приглашайте друзей</b>\n\n' +
    'За первый созданный документ приглашённого друга вы получаете +1 бесплатный документ.\n\n' +
    `Ваша ссылка:\nhttps://t.me/${botUsername}?start=ref_${user.id}\n\n` +
    `Бесплатных документов: ${user.free_left}`
  );
}

function parseInput(f, text) {
  const t = String(text).trim();
  if (t.length > 2000) return { ok: false, error: 'Слишком длинный ответ, сократите его.' };
  switch (f.type) {
    case 'date': {
      const d = parseDate(t);
      return d ? { ok: true, value: d } : { ok: false, error: 'Не понял дату. Формат: ДД.ММ.ГГГГ, например 15.03.2026.' };
    }
    case 'money': {
      const n = parseMoney(t);
      return n ? { ok: true, value: n } : { ok: false, error: 'Не понял сумму. Например: 45000 или 45 тыс.' };
    }
    case 'number': {
      const n = parseNumber(t);
      return n !== null ? { ok: true, value: n } : { ok: false, error: 'Нужно число, например: 10' };
    }
    case 'inn': {
      const n = normalizeInn(t);
      return n ? { ok: true, value: n } : { ok: false, error: 'ИНН — это 10 или 12 цифр.' };
    }
    default:
      return t ? { ok: true, value: t } : { ok: false, error: 'Ответ не может быть пустым.' };
  }
}

async function renderMessage(chatId, s, text, replyMarkup) {
  if (s.msg_id) {
    try {
      await tg.editMessageText(chatId, s.msg_id, text, { reply_markup: replyMarkup });
      return;
    } catch (e) {
      if (/message is not modified/i.test(e.description || '')) return;
    }
  }
  const sent = await tg.sendMessage(chatId, text, { reply_markup: replyMarkup });
  updateSession(s.id, { msg_id: sent.message_id });
}

async function askStep(chatId, sessionId, errorText = null) {
  const s = getSession(sessionId);
  const doc = getTemplate(s.doc_id);
  const f = doc.fields[s.step];
  if (!f) return showConfirm(chatId, s.id);
  const total = visible(doc, s.answers).length;
  const current = s.answers[f.key];
  let text = `<b>${esc(doc.short)}</b> · шаг ${stepNumber(doc, s.answers, s.step)} из ${total}\n\n${esc(label(f, s.answers))}`;
  const h = hint(f, s.answers);
  if (h) text += `\n<i>${esc(h)}</i>`;
  if (current !== undefined && f.type !== 'choice') text += `\n\nСейчас: <b>${esc(String(current).slice(0, 200))}</b>`;
  if (!f.required) text += '\n\n<i>Необязательно — можно пропустить.</i>';
  if (errorText) text += `\n\n⚠️ ${esc(errorText)}`;

  const kb = [];
  if (f.type === 'choice') {
    for (const o of f.options) kb.push([btn(`${current === o.value ? '✅ ' : ''}${o.label}`, `a:${f.key}:${o.value}`)]);
  }
  const nav = [];
  if (s.edit_mode) nav.push(btn('◀️ К проверке', 'confirm'));
  else if (prevPos(doc, s.answers, s.step) !== -1) nav.push(btn('◀️ Назад', 'back'));
  if (f.type !== 'choice' && current !== undefined) nav.push(btn('✅ Оставить', 'keep'));
  if (f.type !== 'choice' && !f.required) nav.push(btn('⏭ Пропустить', 'skip'));
  nav.push(btn('❌ Отмена', 'cancel'));
  kb.push(nav);
  await renderMessage(chatId, s, text, { inline_keyboard: kb });
}

async function startDoc(chatId, docId) {
  const doc = getTemplate(docId);
  if (!doc) return;
  const s = createSession(chatId, docId);
  addEvent(chatId, 'doc_start', { doc: docId });
  await askStep(chatId, s.id);
}

async function advance(chatId, sessionId) {
  const s = getSession(sessionId);
  const doc = getTemplate(s.doc_id);
  if (s.edit_mode) return showConfirm(chatId, s.id);
  const next = nextPos(doc, s.answers, s.step);
  if (next === -1) return showConfirm(chatId, s.id);
  updateSession(s.id, { step: next, status: 'filling' });
  return askStep(chatId, s.id);
}

async function onAnswer(chatId, s, text) {
  const doc = getTemplate(s.doc_id);
  const f = doc.fields[s.step];
  if (!f) return showConfirm(chatId, s.id);
  if (f.type === 'choice') return askStep(chatId, s.id, 'Выберите вариант кнопкой ниже.');
  if (!f.required && ['-', 'нет', 'пропустить', 'пропуск'].includes(text.trim().toLowerCase())) {
    delete s.answers[f.key];
    updateSession(s.id, { answers: s.answers });
    return advance(chatId, s.id);
  }
  const parsed = parseInput(f, text);
  if (!parsed.ok) return askStep(chatId, s.id, parsed.error);
  s.answers[f.key] = parsed.value;
  updateSession(s.id, { answers: s.answers });
  return advance(chatId, s.id);
}

async function showConfirm(chatId, sessionId) {
  const s = getSession(sessionId);
  const doc = getTemplate(s.doc_id);
  updateSession(s.id, { status: 'confirm', edit_mode: 0 });
  const user = getUser(chatId);
  const lines = visible(doc, s.answers).map(({ f }) => `• ${esc(label(f, s.answers))}: <b>${esc(display(f, s.answers[f.key]).slice(0, 90))}</b>`);
  const preview = toTelegram(finalize(doc.build(s.answers)), 450);
  const free = config.devFree || isPro(user) || user.free_left > 0;
  let tail;
  if (isPro(user)) tail = 'У вас активен безлимит — документ бесплатный.';
  else if (user.free_left > 0) tail = '🎁 Бесплатный документ — жмите кнопку.';
  else tail = `Стоимость: ${config.priceDoc} ⭐ (Telegram Stars).`;
  const text = `<b>Проверьте данные</b>\n\n${lines.join('\n')}\n\n<b>Начало документа:</b>\n${preview}\n\n${tail}`;
  const kb = [
    [btn(free ? '✅ Получить документ' : `✅ Получить за ${config.priceDoc} ⭐`, `go:${s.id}`)],
    [btn('✏️ Изменить ответ', 'edit'), btn('🔄 Заполнить заново', `d:${doc.id}`)],
    [btn('❌ Отмена', 'cancel')],
  ];
  await renderMessage(chatId, s, text, { inline_keyboard: kb });
}

async function showEdit(chatId) {
  const s = getActiveSession(chatId);
  if (!s || s.status !== 'confirm') return;
  const doc = getTemplate(s.doc_id);
  const kb = visible(doc, s.answers).map(({ f }) => [btn(label(f, s.answers).slice(0, 40), `e:${f.key}`)]);
  kb.push([btn('◀️ К проверке', 'confirm')]);
  await renderMessage(chatId, s, '<b>Что изменить?</b>', { inline_keyboard: kb });
}

async function editField(chatId, key) {
  const s = getActiveSession(chatId);
  if (!s || s.status !== 'confirm') return;
  const doc = getTemplate(s.doc_id);
  const pos = doc.fields.findIndex((f) => f.key === key);
  if (pos === -1) return;
  updateSession(s.id, { step: pos, status: 'filling', edit_mode: 1 });
  await askStep(chatId, s.id);
}

async function go(chatId, sessionId) {
  const s = getSession(sessionId);
  if (!s || s.chat_id !== chatId) return tg.sendMessage(chatId, 'Заявка не найдена. Начните заново через /menu.');
  if (s.status === 'done' || s.status === 'cancelled' || s.status === 'expired') {
    return tg.sendMessage(chatId, 'Эта заявка уже закрыта. Выберите документ заново.', { reply_markup: mainMenuKeyboard(chatId) });
  }
  if (s.status === 'awaiting_payment' && Date.now() - s.updated_at < 120000) {
    return tg.sendMessage(chatId, 'Счёт уже отправлен выше 👆');
  }
  const user = getUser(chatId);
  const doc = getTemplate(s.doc_id);
  if (config.devFree || isPro(user) || user.free_left > 0) {
    if (!config.devFree && !isPro(user)) updateUser(chatId, { free_left: user.free_left - 1 });
    addEvent(chatId, 'doc_free', { doc: s.doc_id });
    return deliver(chatId, s.id);
  }
  updateSession(s.id, { status: 'awaiting_payment' });
  await tg.sendInvoice({
    chat_id: chatId,
    title: doc.short,
    description: `${doc.title}. PDF + DOCX, можно редактировать.`.slice(0, 250),
    payload: `doc:${s.id}`,
    currency: 'XTR',
    prices: [{ label: doc.short, amount: config.priceDoc }],
  });
  addEvent(chatId, 'invoice_sent', { doc: s.doc_id });
  await renderMessage(chatId, s, `<b>${esc(doc.short)}</b>\n\nСчёт отправлен выше 👆 После оплаты пришлю PDF и DOCX.`, {
    inline_keyboard: [[btn('❌ Отмена', 'cancel')]],
  });
}

async function deliver(chatId, sessionId) {
  const s = getSession(sessionId);
  const doc = getTemplate(s.doc_id);
  const blocks = finalize(doc.build(s.answers));
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `${doc.title.replace(/[^\p{L}\p{N}]+/gu, '_')}_${stamp}`;
  const notice = await tg.sendMessage(chatId, '⏳ Формирую документ…');
  const [pdf, docxBuf] = await Promise.all([
    renderPdf(blocks, { title: doc.title, promo: config.promoFooter }),
    renderDocx(blocks, { title: doc.title, promo: config.promoFooter }),
  ]);
  updateSession(s.id, { status: 'done' });
  try {
    await tg.deleteMessage(chatId, notice.message_id);
  } catch {
    /* не критично */
  }
  await tg.sendDocument(chatId, pdf, `${base}.pdf`, 'application/pdf', { caption: `${doc.title} — PDF` });
  await tg.sendDocument(chatId, docxBuf, `${base}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', {
    caption: `${doc.title} — DOCX, можно редактировать`,
  });
  const user = getUser(chatId);
  const firstDoc = countEvents(chatId, 'doc_done') === 0;
  updateUser(chatId, { docs_done: (user.docs_done || 0) + 1 });
  addEvent(chatId, 'doc_done', { doc: s.doc_id });
  if (firstDoc && user.ref_by) {
    const ref = getUser(user.ref_by);
    if (ref) {
      updateUser(ref.id, { free_left: ref.free_left + 1 });
      try {
        await tg.sendMessage(ref.id, '🎁 Друг создал документ по вашей ссылке — вам начислен +1 бесплатный документ.');
      } catch {
        /* не критично */
      }
    }
  }
  const tip = doc.tip ? `\n\n💡 ${esc(doc.tip)}` : '';
  await tg.sendMessage(
    chatId,
    `Готово! Файлы выше.${tip}\n\nПеред подписанием проверьте документ под свою ситуацию — это шаблон, а не юридическая консультация.\n\nПонравилось? Расскажите друзьям: за каждого, кто создаст документ по вашей ссылке, вы получите +1 бесплатный документ.`,
    { reply_markup: { inline_keyboard: [[btn('📄 Создать ещё документ', 'menu'), shareButton(chatId)]] } },
  );
}

async function cancel(chatId) {
  const s = getActiveSession(chatId);
  if (!s) return tg.sendMessage(chatId, menuText(), { reply_markup: mainMenuKeyboard(chatId) });
  updateSession(s.id, { status: 'cancelled' });
  await renderMessage(chatId, s, 'Заполнение отменено.', { inline_keyboard: [[btn('📄 К списку документов', 'menu')]] });
}

async function showPro(chatId) {
  const user = getUser(chatId);
  const kb = isPro(user) ? { inline_keyboard: [[btn('📄 К списку документов', 'menu')]] } : { inline_keyboard: [[btn(`♾ Купить безлимит за ${config.pricePro} ⭐`, 'buypro')]] };
  await tg.sendMessage(chatId, proText(user), { reply_markup: kb });
}

async function buyPro(chatId) {
  if (config.devFree) return tg.sendMessage(chatId, 'В тестовом режиме все документы бесплатны.');
  await tg.sendInvoice({
    chat_id: chatId,
    title: 'Безлимит на 30 дней',
    description: 'Все документы без ограничений в течение 30 дней.',
    payload: 'pro:0',
    currency: 'XTR',
    prices: [{ label: 'Безлимит 30 дней', amount: config.pricePro }],
  });
}

async function onPreCheckout(q) {
  const [kind, idStr] = String(q.invoice_payload || '').split(':');
  if (kind === 'doc') {
    const s = getSession(Number(idStr));
    if (!s || s.chat_id !== q.from.id) {
      return tg.answerPreCheckoutQuery(q.id, false, 'Заявка не найдена. Начните заново через /menu.');
    }
  } else if (kind !== 'pro') {
    return tg.answerPreCheckoutQuery(q.id, false, 'Неизвестный счёт.');
  }
  return tg.answerPreCheckoutQuery(q.id, true);
}

async function onSuccessfulPayment(msg) {
  const p = msg.successful_payment;
  const chatId = msg.chat.id;
  const [kind, idStr] = String(p.invoice_payload || '').split(':');
  const fresh = recordPayment({
    chargeId: p.telegram_payment_charge_id,
    chatId,
    kind,
    amount: p.total_amount,
    sessionId: kind === 'doc' ? Number(idStr) : null,
  });
  if (!fresh) return;
  console.log(`[payment] chat ${chatId}, ${kind}, ${p.total_amount} ⭐, charge ${p.telegram_payment_charge_id}`);

  if (kind === 'pro') {
    const user = getUser(chatId);
    const base = Math.max(Date.now(), user.pro_until || 0);
    updateUser(chatId, { pro_until: base + config.proDays * 86400000 });
    addEvent(chatId, 'pro_paid');
    return tg.sendMessage(chatId, `✅ Безлимит подключён на ${config.proDays} дней. Все документы теперь бесплатны.`, {
      reply_markup: mainMenuKeyboard(chatId),
    });
  }

  const s = getSession(Number(idStr));
  if (!s || s.status === 'done' || s.status === 'cancelled' || s.status === 'expired') {
    await tg.refundStarPayment(p.telegram_payment_charge_id);
    return tg.sendMessage(chatId, 'Этот документ уже был получен ранее — оплата возвращена.');
  }

  addEvent(chatId, 'doc_paid', { doc: s.doc_id });
  return deliver(chatId, s.id);
}

async function onCommand(msg, text) {
  const chatId = msg.chat.id;
  const [cmdRaw, ...rest] = text.trim().split(/\s+/);
  const cmd = cmdRaw.split('@')[0].toLowerCase();
  const payload = rest.join(' ');
  const from = msg.from;

  if (cmd === '/start') {
    let refBy = null;
    if (payload.startsWith('ref_')) {
      const id = Number(payload.slice(4));
      if (id && id !== from.id) refBy = id;
    }
    const isNew = !getUser(from.id);
    const user = ensureUser(from, refBy);
    const deepDoc = payload.startsWith('doc_') ? getTemplate(payload.slice(4)) : null;
    if (deepDoc) {
      await tg.sendMessage(chatId, `Заполним: <b>${esc(deepDoc.title)}</b>. Отвечайте на вопросы — в конце получите PDF и DOCX.`);
      return startDoc(chatId, deepDoc.id);
    }
    const greeting = isNew ? 'Привет! ' : '';
    await tg.sendMessage(chatId, `${greeting}${menuText()}`, { reply_markup: mainMenuKeyboard(chatId) });
    if (isNew && user.free_left > 0) {
      await tg.sendMessage(chatId, `🎁 Вам доступно ${user.free_left} ${plural(user.free_left, 'бесплатный документ', 'бесплатных документа', 'бесплатных документов')}. Начните с меню выше.`);
    }
    return;
  }
  ensureUser(from);
  switch (cmd) {
    case '/menu':
      return tg.sendMessage(chatId, menuText(), { reply_markup: mainMenuKeyboard(chatId) });
    case '/help':
      return tg.sendMessage(chatId, helpText());
    case '/terms':
      return tg.sendMessage(chatId, termsText());
    case '/pro':
      return showPro(chatId);
    case '/ref':
      return tg.sendMessage(chatId, refText(getUser(chatId)));
    case '/id':
      return tg.sendMessage(chatId, `Ваш ID: <code>${chatId}</code>`);
    case '/stats':
      if (!config.adminIds.includes(chatId)) return tg.sendMessage(chatId, 'Команда доступна только администратору.');
      return tg.sendMessage(chatId, adminStatsText());
    case '/broadcast': {
      if (!config.adminIds.includes(chatId)) return tg.sendMessage(chatId, 'Команда доступна только администратору.');
      if (!payload) return tg.sendMessage(chatId, 'Использование: /broadcast текст сообщения');
      const ids = activeUserIds();
      let sent = 0;
      for (const id of ids) {
        try {
          await tg.sendMessage(id, payload);
          sent++;
        } catch (e) {
          if (e.code === 403) updateUser(id, { blocked: 1 });
        }
        await sleep(40);
      }
      return tg.sendMessage(chatId, `Отправлено: ${sent} из ${ids.length}`);
    }
    case '/refund': {
      if (!config.adminIds.includes(chatId)) return tg.sendMessage(chatId, 'Команда доступна только администратору.');
      try {
        await tg.refundStarPayment(payload.trim());
        return tg.sendMessage(chatId, 'Возврат оформлен.');
      } catch (e) {
        return tg.sendMessage(chatId, `Не удалось: ${esc(e.message)}`);
      }
    }
    default:
      return tg.sendMessage(chatId, 'Не знаю такой команды. Нажмите /menu, чтобы выбрать документ.');
  }
}

function adminStatsText() {
  const st = stats();
  const conv = st.started ? ((st.paidSessions / st.started) * 100).toFixed(1) : '0';
  return (
    '<b>Статистика</b>\n\n' +
    `Пользователей: ${st.users} (за сутки: ${st.usersToday})\n` +
    `Документов выдано: ${st.docsDone} (за сутки: ${st.docsToday})\n` +
    `Платежей: ${st.payments}\n` +
    `Выручка: ${st.revenue} ⭐ (за сутки: ${st.revenueToday} ⭐)\n` +
    `Активных безлимитов: ${st.proUsers}\n` +
    `Начато заполнений: ${st.started}, оплачено: ${st.paidSessions} (${conv}%)`
  );
}

async function onMessage(msg) {
  if (!msg.from || msg.chat.type !== 'private') return;
  const chatId = msg.chat.id;
  if (msg.successful_payment) return onSuccessfulPayment(msg);
  if (!msg.text) {
    if (getActiveSession(chatId)) await tg.sendMessage(chatId, 'Отвечайте текстом или кнопками под сообщением.');
    return;
  }
  if (msg.text.startsWith('/')) return onCommand(msg, msg.text);
  ensureUser(msg.from);
  const s = getActiveSession(chatId);
  if (s && s.status === 'filling') return onAnswer(chatId, s, msg.text);
  if (s && s.status === 'confirm') {
    return tg.sendMessage(chatId, 'Документ уже заполнен. Нажмите «Получить документ» или «Изменить ответ».');
  }
  return tg.sendMessage(chatId, menuText(), { reply_markup: mainMenuKeyboard(chatId) });
}

async function onCallback(cq) {
  const chatId = cq.message?.chat?.id;
  if (!chatId || !cq.from) return;
  await tg.answerCallbackQuery(cq.id).catch(() => {});
  ensureUser(cq.from);
  const data = cq.data || '';
  const s = getActiveSession(chatId);

  if (data.startsWith('d:')) return startDoc(chatId, data.slice(2));
  if (data === 'menu') return tg.sendMessage(chatId, menuText(), { reply_markup: mainMenuKeyboard(chatId) });
  if (data === 'help') return tg.sendMessage(chatId, helpText());
  if (data === 'pro') return showPro(chatId);
  if (data === 'buypro') return buyPro(chatId);
  if (data === 'ref') return tg.sendMessage(chatId, refText(getUser(chatId)));
  if (data === 'cancel') return cancel(chatId);
  if (data.startsWith('go:')) return go(chatId, Number(data.slice(3)));

  if (!s) return tg.sendMessage(chatId, menuText(), { reply_markup: mainMenuKeyboard(chatId) });
  if (data.startsWith('a:')) {
    if (s.status !== 'filling') return;
    const rest = data.slice(2);
    const sep = rest.indexOf(':');
    const key = rest.slice(0, sep);
    const value = rest.slice(sep + 1);
    const doc = getTemplate(s.doc_id);
    const f = doc.fields[s.step];
    if (!f || f.key !== key) return askStep(chatId, s.id);
    s.answers[key] = value;
    updateSession(s.id, { answers: s.answers });
    return advance(chatId, s.id);
  }
  if (data === 'back') {
    if (s.status !== 'filling') return;
    const doc = getTemplate(s.doc_id);
    const prev = prevPos(doc, s.answers, s.step);
    if (prev === -1) return askStep(chatId, s.id);
    updateSession(s.id, { step: prev });
    return askStep(chatId, s.id);
  }
  if (data === 'keep' || data === 'skip') {
    if (s.status !== 'filling') return;
    const doc = getTemplate(s.doc_id);
    const f = doc.fields[s.step];
    if (data === 'skip' && f && !f.required && f.type !== 'choice') delete s.answers[f.key];
    updateSession(s.id, { answers: s.answers });
    return advance(chatId, s.id);
  }
  if (data === 'confirm') return showConfirm(chatId, s.id);
  if (data === 'edit') return showEdit(chatId);
  if (data.startsWith('e:')) return editField(chatId, data.slice(2));
  return tg.sendMessage(chatId, menuText(), { reply_markup: mainMenuKeyboard(chatId) });
}

async function onInlineQuery(q) {
  const link = `https://t.me/${botUsername}?start=ref_${q.from.id}`;
  const results = [
    {
      type: 'article',
      id: 'share',
      title: `${botName} — документы за 2 минуты`,
      description: 'Договоры, расписки, претензии, иски. PDF и DOCX в чат.',
      input_message_content: {
        message_text: `<b>${esc(botName)}</b> — документы за 2 минуты прямо в Telegram.\n\nДоговоры, расписки, претензии, иски: ответил на вопросы — получил PDF и DOCX.\n\n${freeDocsLine()}`,
        parse_mode: 'HTML',
      },
      reply_markup: { inline_keyboard: [[{ text: 'Открыть бота', url: link }]] },
    },
  ];
  try {
    await tg.call('answerInlineQuery', { inline_query_id: q.id, results, cache_time: 0, is_personal: true });
  } catch (e) {
    console.error('[inline]', e.message);
  }
}

export async function onUpdate(u) {
  if (u.message) return onMessage(u.message);
  if (u.callback_query) return onCallback(u.callback_query);
  if (u.pre_checkout_query) return onPreCheckout(u.pre_checkout_query);
  if (u.inline_query) return onInlineQuery(u.inline_query);
}
