import { config } from './config.js';
import { getTemplate, templatesFor } from './templates/index.js';
import { tr } from './i18n.js';
import {
  activeUserIds,
  addEvent,
  clearAdminState,
  countEvents,
  createSession,
  ensureUser,
  getActiveSession,
  getAdminState,
  getSession,
  getUser,
  grantDocs,
  grantPro,
  isBiz,
  isPro,
  recordPayment,
  stats,
  updateSession,
  updateUser,
  usePromo,
} from './store.js';
import { priceDoc, pricePro, priceBiz, freeDocs } from './settings.js';
import { adminCommands, initAdmin, isAdmin, onAdminCallback, onAdminText, showAdminMenu } from './admin.js';
import { escapeHtml, groupDigits, normalizeCode, normalizeInn, parseDate, parseMoney, parseNumber, plural } from './format.js';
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
const langOf = (user) => (user && user.lang === 'ua' ? 'ua' : 'ru');
const docLang = (doc) => (doc && doc.lang === 'ua' ? 'ua' : 'ru');
const supportLine = (lang) => (config.support ? tr(lang, 'support_line', { support: esc(config.support) }) : '');
const supportTickets = new Map();
const pendingBiz = new Set();
const unlimited = (user) => !!user && (isAdmin(user.id) || isPro(user) || isBiz(user));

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
    { command: 'lang', description: 'Страна / Країна' },
    { command: 'pro', description: 'Тарифы' },
    { command: 'ref', description: 'Пригласить друга' },
    { command: 'promo', description: 'Промокод' },
    { command: 'help', description: 'Помощь' },
    { command: 'support', description: 'Поддержка' },
    { command: 'terms', description: 'Условия использования' },
  ]);
  initAdmin({ tg, botUsername });
  for (const id of config.adminIds) {
    try {
      await tg.call('setMyCommands', { commands: adminCommands(), scope: { type: 'chat', chat_id: id } });
    } catch (e) {
      console.error('[admin] не удалось задать команды админа:', e.message);
    }
  }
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

function freeLine(lang) {
  const n = freeDocs();
  return n === 1 ? tr(lang, 'free_1') : tr(lang, 'free_n', { n });
}

function freeWord(lang, n) {
  return plural(n, tr(lang, 'free_word_1'), tr(lang, 'free_word_2'), tr(lang, 'free_word_5'));
}

function promoFor(lang, user) {
  if (!config.promoFooter) return '';
  if (user && (isAdmin(user.id) || isBiz(user))) return '';
  return tr(lang, 'promo_footer', { bot: config.botUsername });
}

function shareButton(chatId, lang) {
  const link = `https://t.me/${botUsername}?start=ref_${chatId}`;
  const text = tr(lang, 'share_text');
  return { text: tr(lang, 'btn_share'), url: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}` };
}

function mainMenuKeyboard(chatId, lang) {
  const list = templatesFor(lang);
  const rows = [];
  for (let i = 0; i < list.length; i += 2) {
    const row = [btn(list[i].short, `d:${list[i].id}`)];
    if (list[i + 1]) row.push(btn(list[i + 1].short, `d:${list[i + 1].id}`));
    rows.push(row);
  }
  rows.push([btn(tr(lang, 'btn_pro'), 'pro'), btn(tr(lang, 'btn_help'), 'help')]);
  rows.push([shareButton(chatId, lang), btn(tr(lang, 'btn_lang'), 'lang')]);
  return { inline_keyboard: rows };
}

function menuText(lang) {
  return `${tr(lang, 'menu_title', { brand: esc(botName) })}\n\n${tr(lang, 'menu_text')}\n\n${freeLine(lang)}`;
}

function helpText(lang) {
  return tr(lang, 'help', { doc: priceDoc(), days: config.proDays, pro: pricePro(), bdays: config.bizDays, biz: priceBiz(), free: freeLine(lang), support: supportLine(lang) });
}

function termsText(lang) {
  return tr(lang, 'terms', { support: supportLine(lang) });
}

function proText(user, lang) {
  let status;
  if (isAdmin(user.id)) status = tr(lang, 'admin_unlimited');
  else if (isBiz(user)) status = tr(lang, 'pro_status_biz', { date: new Date(user.biz_until).toLocaleDateString('ru-RU') });
  else if (isPro(user)) status = tr(lang, 'pro_status_active', { date: new Date(user.pro_until).toLocaleDateString('ru-RU') });
  else status = tr(lang, 'pro_status_free', { n: user.free_left });
  return tr(lang, 'pro_title', { doc: priceDoc(), days: config.proDays, pro: pricePro(), bdays: config.bizDays, biz: priceBiz(), status });
}

function refText(user, lang) {
  return tr(lang, 'ref_text', { link: `https://t.me/${botUsername}?start=ref_${user.id}`, n: user.free_left });
}

async function sendSignInfo(chatId) {
  await tg.sendMessage(chatId, tr('ua', 'sign_info'), {
    reply_markup: { inline_keyboard: [[{ text: tr('ua', 'sign_open'), url: 'https://ca.diia.gov.ua/sign' }]] },
  });
}

async function sendLangChoice(chatId) {
  await tg.sendMessage(chatId, tr('ru', 'lang_prompt'), {
    reply_markup: { inline_keyboard: [[btn(tr('ua', 'lang_btn_ua'), 'lang:ua')], [btn(tr('ru', 'lang_btn_ru'), 'lang:ru')]] },
  });
}

function parseInput(f, text, lang) {
  const t = String(text).trim();
  if (t.length > 2000) return { ok: false, error: tr(lang, 'err_long') };
  switch (f.type) {
    case 'date': {
      const d = parseDate(t);
      return d ? { ok: true, value: d } : { ok: false, error: tr(lang, 'err_date') };
    }
    case 'money': {
      const n = parseMoney(t);
      return n ? { ok: true, value: n } : { ok: false, error: tr(lang, 'err_money') };
    }
    case 'number': {
      const n = parseNumber(t);
      return n !== null ? { ok: true, value: n } : { ok: false, error: tr(lang, 'err_number') };
    }
    case 'inn': {
      const n = normalizeInn(t);
      return n ? { ok: true, value: n } : { ok: false, error: tr(lang, 'err_code') };
    }
    case 'code': {
      const n = normalizeCode(t);
      return n ? { ok: true, value: n } : { ok: false, error: tr(lang, 'err_code') };
    }
    default:
      return t ? { ok: true, value: t } : { ok: false, error: tr(lang, 'err_empty') };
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
  const lang = docLang(doc);
  const f = doc.fields[s.step];
  if (!f) return showConfirm(chatId, s.id);
  const total = visible(doc, s.answers).length;
  const current = s.answers[f.key];
  let text = `<b>${esc(doc.short)}</b> · ${tr(lang, 'step', { i: stepNumber(doc, s.answers, s.step), n: total })}\n\n${esc(label(f, s.answers))}`;
  const h = hint(f, s.answers);
  if (h) text += `\n<i>${esc(h)}</i>`;
  if (current !== undefined && f.type !== 'choice') text += `\n\n${tr(lang, 'current', { v: esc(String(current).slice(0, 200)) })}`;
  if (!f.required) text += `\n\n<i>${tr(lang, 'optional')}</i>`;
  if (errorText) text += `\n\n⚠️ ${esc(errorText)}`;

  const kb = [];
  if (f.type === 'choice') {
    for (const o of f.options) kb.push([btn(`${current === o.value ? '✅ ' : ''}${o.label}`, `a:${f.key}:${o.value}`)]);
  }
  const nav = [];
  if (s.edit_mode) nav.push(btn(tr(lang, 'btn_to_confirm'), 'confirm'));
  else if (prevPos(doc, s.answers, s.step) !== -1) nav.push(btn(tr(lang, 'btn_back'), 'back'));
  if (f.type !== 'choice' && current !== undefined) nav.push(btn(tr(lang, 'btn_keep'), 'keep'));
  if (f.type !== 'choice' && !f.required) nav.push(btn(tr(lang, 'btn_skip'), 'skip'));
  nav.push(btn(tr(lang, 'btn_cancel'), 'cancel'));
  kb.push(nav);
  await renderMessage(chatId, s, text, { inline_keyboard: kb });
}

async function startDoc(chatId, docId) {
  const doc = getTemplate(docId);
  if (!doc) return;
  clearAdminState(chatId);
  const user = getUser(chatId);
  if (user && user.lang !== doc.lang) updateUser(chatId, { lang: doc.lang });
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
  const lang = docLang(doc);
  const f = doc.fields[s.step];
  if (!f) return showConfirm(chatId, s.id);
  if (f.type === 'choice') return askStep(chatId, s.id, tr(lang, 'err_choice'));
  if (!f.required && ['-', 'нет', 'пропустить', 'пропуск', 'ні', 'пропустити'].includes(text.trim().toLowerCase())) {
    delete s.answers[f.key];
    updateSession(s.id, { answers: s.answers });
    return advance(chatId, s.id);
  }
  const parsed = parseInput(f, text, lang);
  if (!parsed.ok) return askStep(chatId, s.id, parsed.error);
  s.answers[f.key] = parsed.value;
  updateSession(s.id, { answers: s.answers });
  return advance(chatId, s.id);
}

async function showConfirm(chatId, sessionId) {
  const s = getSession(sessionId);
  const doc = getTemplate(s.doc_id);
  const lang = docLang(doc);
  updateSession(s.id, { status: 'confirm', edit_mode: 0 });
  const user = getUser(chatId);
  const lines = visible(doc, s.answers).map(({ f }) => `• ${esc(label(f, s.answers))}: <b>${esc(display(f, s.answers[f.key]).slice(0, 90))}</b>`);
  const preview = toTelegram(finalize(doc.build(s.answers)), 450);
  const free = config.devFree || unlimited(user) || user.free_left > 0;
  let tail;
  if (isAdmin(user.id)) tail = tr(lang, 'admin_unlimited');
  else if (isPro(user)) tail = tr(lang, 'confirm_pro');
  else if (user.free_left > 0) tail = tr(lang, 'confirm_free');
  else tail = tr(lang, 'confirm_paid', { price: priceDoc() });
  const text = `${tr(lang, 'confirm_title')}\n\n${lines.join('\n')}\n\n${tr(lang, 'confirm_preview')}\n${preview}\n\n${tail}`;
  const kb = [
    [btn(free ? tr(lang, 'btn_get') : tr(lang, 'btn_get_paid', { price: priceDoc() }), `go:${s.id}`)],
    [btn(tr(lang, 'btn_edit'), 'edit'), btn(tr(lang, 'btn_restart'), `d:${doc.id}`)],
    [btn(tr(lang, 'btn_cancel'), 'cancel')],
  ];
  await renderMessage(chatId, s, text, { inline_keyboard: kb });
}

async function showEdit(chatId) {
  const s = getActiveSession(chatId);
  if (!s || s.status !== 'confirm') return;
  const doc = getTemplate(s.doc_id);
  const lang = docLang(doc);
  const kb = visible(doc, s.answers).map(({ f }) => [btn(label(f, s.answers).slice(0, 40), `e:${f.key}`)]);
  kb.push([btn(tr(lang, 'btn_to_confirm'), 'confirm')]);
  await renderMessage(chatId, s, tr(lang, 'edit_title'), { inline_keyboard: kb });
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
  if (!s || s.chat_id !== chatId) {
    const lang = langOf(getUser(chatId));
    return tg.sendMessage(chatId, tr(lang, 'not_found'));
  }
  const doc = getTemplate(s.doc_id);
  const lang = docLang(doc);
  if (s.status === 'done' || s.status === 'cancelled' || s.status === 'expired') {
    return tg.sendMessage(chatId, tr(lang, 'stale'), { reply_markup: mainMenuKeyboard(chatId, lang) });
  }
  if (s.status === 'awaiting_payment' && Date.now() - s.updated_at < 120000) {
    return tg.sendMessage(chatId, tr(lang, 'invoice_already'));
  }
  const user = getUser(chatId);
  if (config.devFree || unlimited(user) || user.free_left > 0) {
    if (!config.devFree && !unlimited(user)) updateUser(chatId, { free_left: user.free_left - 1 });
    addEvent(chatId, 'doc_free', { doc: s.doc_id });
    return deliver(chatId, s.id);
  }
  updateSession(s.id, { status: 'awaiting_payment' });
  await tg.sendInvoice({
    chat_id: chatId,
    title: doc.short,
    description: tr(lang, 'invoice_desc', { title: doc.title }).slice(0, 250),
    payload: `doc:${s.id}`,
    currency: 'XTR',
    prices: [{ label: doc.short, amount: priceDoc() }],
  });
  addEvent(chatId, 'invoice_sent', { doc: s.doc_id });
  await renderMessage(chatId, s, tr(lang, 'invoice_sent', { short: esc(doc.short) }), { inline_keyboard: [[btn(tr(lang, 'btn_cancel'), 'cancel')]] });
}

async function deliver(chatId, sessionId) {
  const s = getSession(sessionId);
  const doc = getTemplate(s.doc_id);
  const lang = docLang(doc);
  const user = getUser(chatId);
  const blocks = finalize(doc.build(s.answers));
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `${doc.title.replace(/[^\p{L}\p{N}]+/gu, '_')}_${stamp}`;
  const notice = await tg.sendMessage(chatId, tr(lang, 'generating'));
  const [pdf, docxBuf] = await Promise.all([
    renderPdf(blocks, { title: doc.title, promo: promoFor(lang, user) }),
    renderDocx(blocks, { title: doc.title, promo: promoFor(lang, user) }),
  ]);
  updateSession(s.id, { status: 'done' });
  try {
    await tg.deleteMessage(chatId, notice.message_id);
  } catch {
    /* не критично */
  }
  await tg.sendDocument(chatId, pdf, `${base}.pdf`, 'application/pdf', { caption: `${doc.title} — PDF` });
  await tg.sendDocument(chatId, docxBuf, `${base}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', {
    caption: `${doc.title} — ${tr(lang, 'caption_docx')}`,
  });
  const firstDoc = countEvents(chatId, 'doc_done') === 0;
  updateUser(chatId, { docs_done: (user.docs_done || 0) + 1 });
  addEvent(chatId, 'doc_done', { doc: s.doc_id });
  if (firstDoc && user.ref_by) {
    const ref = getUser(user.ref_by);
    if (ref) {
      updateUser(ref.id, { free_left: ref.free_left + 1 });
      try {
        await tg.sendMessage(ref.id, tr(langOf(ref), 'ref_bonus'));
      } catch {
        /* не критично */
      }
    }
  }
  const tip = doc.tip ? `\n\n💡 ${esc(doc.tip)}` : '';
  const finalKb = [[btn(tr(lang, 'btn_more'), 'menu'), shareButton(chatId, lang)]];
  if (lang === 'ua') finalKb.push([btn(tr(lang, 'btn_sign'), 'sign')]);
  await tg.sendMessage(chatId, `${tr(lang, 'done')}${tip}\n\n${tr(lang, 'done_note')}\n\n${tr(lang, 'share_note')}`, {
    reply_markup: { inline_keyboard: finalKb },
  });
}

async function cancel(chatId) {
  const s = getActiveSession(chatId);
  if (!s) {
    const lang = langOf(getUser(chatId));
    return tg.sendMessage(chatId, menuText(lang), { reply_markup: mainMenuKeyboard(chatId, lang) });
  }
  const lang = docLang(getTemplate(s.doc_id));
  updateSession(s.id, { status: 'cancelled' });
  await renderMessage(chatId, s, tr(lang, 'cancelled'), { inline_keyboard: [[btn(tr(lang, 'btn_menu'), 'menu')]] });
}

async function showPro(chatId, lang) {
  const user = getUser(chatId);
  const rows = [];
  if (!unlimited(user)) rows.push([btn(tr(lang, 'btn_buy_pro', { price: pricePro() }), 'buypro')]);
  if (!isAdmin(user.id) && !isBiz(user)) rows.push([btn(tr(lang, 'btn_buy_biz', { price: priceBiz() }), 'buybiz')]);
  rows.push([btn(tr(lang, 'btn_menu'), 'menu')]);
  await tg.sendMessage(chatId, proText(user, lang), { reply_markup: { inline_keyboard: rows } });
}

async function buyPro(chatId, lang) {
  if (config.devFree) return tg.sendMessage(chatId, tr(lang, 'dev_free'));
  await tg.sendInvoice({
    chat_id: chatId,
    title: tr(lang, 'pro_invoice_title'),
    description: tr(lang, 'pro_invoice_desc'),
    payload: 'pro:0',
    currency: 'XTR',
    prices: [{ label: tr(lang, 'pro_invoice_title'), amount: pricePro() }],
  });
}

async function buyBiz(chatId, lang) {
  if (config.devFree) return tg.sendMessage(chatId, tr(lang, 'dev_free'));
  await tg.sendInvoice({
    chat_id: chatId,
    title: tr(lang, 'biz_invoice_title'),
    description: tr(lang, 'biz_invoice_desc'),
    payload: 'biz:0',
    currency: 'XTR',
    prices: [{ label: tr(lang, 'biz_invoice_title'), amount: priceBiz() }],
  });
}

async function onPreCheckout(q) {
  const [kind, idStr] = String(q.invoice_payload || '').split(':');
  if (kind === 'doc') {
    const s = getSession(Number(idStr));
    if (!s || s.chat_id !== q.from.id) {
      return tg.answerPreCheckoutQuery(q.id, false, 'Заявка не найдена. Начните заново через /menu.');
    }
  } else if (kind !== 'pro' && kind !== 'biz') {
    return tg.answerPreCheckoutQuery(q.id, false, 'Неизвестный счёт.');
  }
  return tg.answerPreCheckoutQuery(q.id, true);
}

async function onSuccessfulPayment(msg) {
  const p = msg.successful_payment;
  const chatId = msg.chat.id;
  const lang = langOf(getUser(chatId));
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
    return tg.sendMessage(chatId, tr(lang, 'pro_activated', { days: config.proDays }), { reply_markup: mainMenuKeyboard(chatId, lang) });
  }

  if (kind === 'biz') {
    const user = getUser(chatId);
    const base = Math.max(Date.now(), user.biz_until || 0);
    updateUser(chatId, { biz_until: base + config.bizDays * 86400000 });
    addEvent(chatId, 'biz_paid');
    return tg.sendMessage(chatId, tr(lang, 'biz_activated', { days: config.bizDays }), { reply_markup: mainMenuKeyboard(chatId, lang) });
  }

  const s = getSession(Number(idStr));
  if (!s || s.status === 'done' || s.status === 'cancelled' || s.status === 'expired') {
    await tg.refundStarPayment(p.telegram_payment_charge_id);
    return tg.sendMessage(chatId, tr(lang, 'refund_dup'));
  }

  addEvent(chatId, 'doc_paid', { doc: s.doc_id });
  return deliver(chatId, s.id);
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
    `Тариф «Бизнес»: ${st.bizUsers}\n` +
    `Начато заполнений: ${st.started}, оплачено: ${st.paidSessions} (${conv}%)`
  );
}

async function activatePromo(chatId, code) {
  const user = getUser(chatId);
  const lang = langOf(user);
  const res = usePromo(String(code).trim().toUpperCase(), chatId);
  if (!res.ok) {
    const key = { not_found: 'promo_not_found', inactive: 'promo_inactive', limit: 'promo_limit', used: 'promo_used' }[res.error];
    return tg.sendMessage(chatId, tr(lang, key));
  }
  const p = res.promo;
  if (p.kind === 'docs') {
    grantDocs(chatId, p.amount);
    return tg.sendMessage(chatId, tr(lang, 'promo_docs', { n: p.amount, word: freeWord(lang, p.amount) }));
  }
  grantPro(chatId, p.amount);
  return tg.sendMessage(chatId, tr(lang, 'promo_days', { n: p.amount, word: plural(p.amount, tr(lang, 'day_1'), tr(lang, 'day_2'), tr(lang, 'day_5')) }));
}

async function onCommand(msg, text) {
  const chatId = msg.chat.id;
  const [cmdRaw, ...rest] = text.trim().split(/\s+/);
  const cmd = cmdRaw.split('@')[0].toLowerCase();
  const payload = rest.join(' ');
  const from = msg.from;
  const isNew = !getUser(from.id);
  let user;

  if (cmd === '/start') {
    let refBy = null;
    if (payload.startsWith('ref_')) {
      const id = Number(payload.slice(4));
      if (id && id !== from.id) refBy = id;
    }
    user = ensureUser(from, refBy);
    if (user.blocked) return;
    const deepDoc = payload.startsWith('doc_') ? getTemplate(payload.slice(4)) : null;
    if (deepDoc) {
      await tg.sendMessage(chatId, tr(docLang(deepDoc), 'deep_intro', { title: esc(deepDoc.title) }));
      return startDoc(chatId, deepDoc.id);
    }
    if (payload.startsWith('promo_')) {
      await activatePromo(chatId, payload.slice(6));
      if (isNew) return sendLangChoice(chatId);
      const l0 = langOf(user);
      return tg.sendMessage(chatId, menuText(l0), { reply_markup: mainMenuKeyboard(chatId, l0) });
    }
    if (payload === 'biz') {
      if (isNew) {
        pendingBiz.add(chatId);
        return sendLangChoice(chatId);
      }
      return showPro(chatId, langOf(user));
    }
    if (isNew) return sendLangChoice(chatId);
    const l = langOf(user);
    return tg.sendMessage(chatId, menuText(l), { reply_markup: mainMenuKeyboard(chatId, l) });
  }

  user = ensureUser(from);
  if (user.blocked) return;
  const lang = langOf(user);
  switch (cmd) {
    case '/menu':
      return tg.sendMessage(chatId, menuText(lang), { reply_markup: mainMenuKeyboard(chatId, lang) });
    case '/help':
      return tg.sendMessage(chatId, helpText(lang));
    case '/terms':
      return tg.sendMessage(chatId, termsText(lang));
    case '/support':
    case '/paysupport':
      supportTickets.set(chatId, { kind: cmd === '/paysupport' ? 'оплата' : 'вопрос', until: Date.now() + 30 * 60 * 1000 });
      return tg.sendMessage(chatId, tr(lang, 'support_intro'));
    case '/pro':
      return showPro(chatId, lang);
    case '/ref':
      return tg.sendMessage(chatId, refText(user, lang));
    case '/lang':
      return sendLangChoice(chatId);
    case '/id':
      return tg.sendMessage(chatId, tr(lang, 'your_id', { id: chatId }));
    case '/promo':
      if (!payload) return tg.sendMessage(chatId, tr(lang, 'promo_usage'));
      return activatePromo(chatId, payload);
    case '/admin':
      if (!isAdmin(chatId)) return tg.sendMessage(chatId, tr(lang, 'admin_only'));
      return showAdminMenu(chatId);
    case '/stats':
      if (!config.adminIds.includes(chatId)) return tg.sendMessage(chatId, tr(lang, 'admin_only'));
      return tg.sendMessage(chatId, adminStatsText());
    case '/broadcast': {
      if (!config.adminIds.includes(chatId)) return tg.sendMessage(chatId, tr(lang, 'admin_only'));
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
      if (!config.adminIds.includes(chatId)) return tg.sendMessage(chatId, tr(lang, 'admin_only'));
      try {
        await tg.refundStarPayment(payload.trim());
        return tg.sendMessage(chatId, 'Возврат оформлен.');
      } catch (e) {
        return tg.sendMessage(chatId, `Не удалось: ${esc(e.message)}`);
      }
    }
    default:
      return tg.sendMessage(chatId, tr(lang, 'unknown_cmd'));
  }
}

async function onMessage(msg) {
  if (!msg.from || msg.chat.type !== 'private') return;
  const chatId = msg.chat.id;
  if (msg.successful_payment) return onSuccessfulPayment(msg);
  if (msg.text && msg.text.startsWith('/')) return onCommand(msg, msg.text);
  const user = ensureUser(msg.from);
  if (user.blocked) return;
  const lang = langOf(user);
  if (msg.text && isAdmin(chatId) && getAdminState(chatId)) {
    if (await onAdminText(chatId, msg.text)) return;
  }
  if (!msg.text) {
    const s = getActiveSession(chatId);
    if (s) await tg.sendMessage(chatId, tr(docLang(getTemplate(s.doc_id)), 'text_only'));
    return;
  }
  const ticket = supportTickets.get(chatId);
  if (ticket) {
    supportTickets.delete(chatId);
    if (ticket.until > Date.now()) {
      const name = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ') || msg.from.username || String(chatId);
      for (const id of config.adminIds) {
        await tg
          .sendMessage(id, tr('ru', 'support_admin', { kind: ticket.kind, name: esc(name), id: chatId, text: esc(msg.text) }))
          .catch(() => {});
      }
      return tg.sendMessage(chatId, tr(lang, 'support_sent'));
    }
  }
  const s = getActiveSession(chatId);
  if (s && s.status === 'filling') return onAnswer(chatId, s, msg.text);
  if (s && s.status === 'confirm') {
    return tg.sendMessage(chatId, tr(docLang(getTemplate(s.doc_id)), 'filling_done'));
  }
  return tg.sendMessage(chatId, menuText(lang), { reply_markup: mainMenuKeyboard(chatId, lang) });
}

async function onCallback(cq) {
  const chatId = cq.message?.chat?.id;
  if (!chatId || !cq.from) return;
  await tg.answerCallbackQuery(cq.id).catch(() => {});
  const user = ensureUser(cq.from);
  if (user.blocked) return;
  const lang = langOf(user);
  const data = cq.data || '';
  if (data.startsWith('adm:')) {
    if (isAdmin(chatId)) await onAdminCallback(cq);
    return;
  }
  const s = getActiveSession(chatId);

  if (data.startsWith('d:')) return startDoc(chatId, data.slice(2));
  if (data === 'menu') return tg.sendMessage(chatId, menuText(lang), { reply_markup: mainMenuKeyboard(chatId, lang) });
  if (data === 'help') return tg.sendMessage(chatId, helpText(lang));
  if (data === 'pro') return showPro(chatId, lang);
  if (data === 'buypro') return buyPro(chatId, lang);
  if (data === 'buybiz') return buyBiz(chatId, lang);
  if (data === 'ref') return tg.sendMessage(chatId, refText(user, lang));
  if (data === 'sign') return sendSignInfo(chatId);
  if (data === 'lang') return sendLangChoice(chatId);
  if (data.startsWith('lang:')) {
    const l = data.slice(5) === 'ua' ? 'ua' : 'ru';
    updateUser(chatId, { lang: l });
    const u = getUser(chatId);
    await tg.sendMessage(chatId, menuText(l), { reply_markup: mainMenuKeyboard(chatId, l) });
    if (u.free_left > 0 && !u.docs_done) {
      await tg.sendMessage(chatId, tr(l, 'free_left', { n: u.free_left, word: freeWord(l, u.free_left) }));
    }
    if (pendingBiz.delete(chatId)) await showPro(chatId, l);
    return;
  }
  if (data === 'cancel') return cancel(chatId);
  if (data.startsWith('go:')) return go(chatId, Number(data.slice(3)));

  if (!s) return tg.sendMessage(chatId, menuText(lang), { reply_markup: mainMenuKeyboard(chatId, lang) });
  const doc = getTemplate(s.doc_id);

  if (data.startsWith('a:')) {
    if (s.status !== 'filling') return;
    const rest = data.slice(2);
    const sep = rest.indexOf(':');
    const key = rest.slice(0, sep);
    const value = rest.slice(sep + 1);
    const f = doc.fields[s.step];
    if (!f || f.key !== key) return askStep(chatId, s.id);
    s.answers[key] = value;
    updateSession(s.id, { answers: s.answers });
    return advance(chatId, s.id);
  }
  if (data === 'back') {
    if (s.status !== 'filling') return;
    const prev = prevPos(doc, s.answers, s.step);
    if (prev === -1) return askStep(chatId, s.id);
    updateSession(s.id, { step: prev });
    return askStep(chatId, s.id);
  }
  if (data === 'keep' || data === 'skip') {
    if (s.status !== 'filling') return;
    const f = doc.fields[s.step];
    if (data === 'skip' && f && !f.required && f.type !== 'choice') delete s.answers[f.key];
    updateSession(s.id, { answers: s.answers });
    return advance(chatId, s.id);
  }
  if (data === 'confirm') return showConfirm(chatId, s.id);
  if (data === 'edit') return showEdit(chatId);
  if (data.startsWith('e:')) return editField(chatId, data.slice(2));
  return tg.sendMessage(chatId, menuText(lang), { reply_markup: mainMenuKeyboard(chatId, lang) });
}

async function onInlineQuery(q) {
  const lang = langOf(getUser(q.from.id));
  const link = `https://t.me/${botUsername}?start=ref_${q.from.id}`;
  const results = [
    {
      type: 'article',
      id: 'share',
      title: tr(lang, 'inline_title', { brand: botName }),
      description: tr(lang, 'inline_desc'),
      input_message_content: {
        message_text: tr(lang, 'inline_text', { brand: esc(botName), free: freeLine(lang) }),
        parse_mode: 'HTML',
      },
      reply_markup: { inline_keyboard: [[{ text: tr(lang, 'btn_open_bot'), url: link }]] },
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
