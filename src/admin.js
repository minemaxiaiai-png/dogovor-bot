import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { getTemplate } from './templates/index.js';
import { priceDoc, pricePro, priceBiz, freeDocs } from './settings.js';
import {
  adminStats,
  allPayments,
  clearAdminState,
  createPromo,
  disablePromo,
  findUser,
  getAdminState,
  getActiveSession,
  getPromo,
  getUser,
  grantDocs,
  grantBiz,
  grantPro,
  listPromos,
  markRefunded,
  recentPayments,
  recentUsers,
  revokeBiz,
  revokePro,
  segmentCount,
  segmentIds,
  setAdminState,
  setBlocked,
  setFreeDocs,
  setSetting,
  updateSession,
  userSummary,
} from './store.js';
import { escapeHtml } from './format.js';

const esc = escapeHtml;
const B = (text, data) => ({ text, callback_data: data });
const kb = (rows) => ({ inline_keyboard: rows });
const BACK = [B('◀️ В меню', 'adm:menu')];
const CANCEL = (to) => [B('❌ Скасувати', to)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SET_LABELS = { price_doc: 'ціна документа', price_pro: 'ціна безліміту', price_biz: 'ціна тарифу «Бізнес»', free_docs: 'безкоштовних документів новим' };
const KIND_LABELS = { doc: 'документ', pro: 'безліміт', biz: 'бізнес' };

let tg = null;
let botUsername = '';

export function initAdmin(ctx) {
  tg = ctx.tg;
  botUsername = ctx.botUsername || '';
}

export const isAdmin = (chatId) => config.adminIds.includes(chatId);

export const adminCommands = () => [
  { command: 'admin', description: 'Адмін-панель' },
  { command: 'stats', description: 'Статистика' },
  { command: 'broadcast', description: 'Розсилка' },
  { command: 'refund', description: 'Повернення платежу' },
];

const fmtDate = (ts) => new Date(ts).toLocaleDateString('uk-UA');
const fmtDateTime = (ts) => new Date(ts).toLocaleString('uk-UA');

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

async function edit(chatId, mid, text, markup) {
  if (mid) {
    try {
      await tg.editMessageText(chatId, mid, text, { reply_markup: markup });
      return;
    } catch (e) {
      if (/message is not modified/i.test(e.description || '')) return;
    }
  }
  await tg.sendMessage(chatId, text, { reply_markup: markup });
}

export async function showAdminMenu(chatId, mid = null) {
  clearAdminState(chatId);
  const active = getActiveSession(chatId);
  if (active) updateSession(active.id, { status: 'cancelled' });
  const rows = [
    [B('📊 Статистика', 'adm:stats'), B('👥 Користувачі', 'adm:users')],
    [B('📢 Розсилка', 'adm:bcast'), B('💳 Платежі', 'adm:pay')],
    [B('🎟 Промокоди', 'adm:promo'), B('⚙️ Налаштування', 'adm:set')],
    [B('🧾 Логи', 'adm:logs'), B('❌ Закрити', 'adm:close')],
  ];
  await edit(chatId, mid, '🛠 <b>Адмін-панель</b>\n\nОберіть розділ:', kb(rows));
}

async function showStats(chatId, mid) {
  const st = adminStats();
  const conv = st.started ? ((st.paidSessions / st.started) * 100).toFixed(1) : '0';
  const text =
    '<b>📊 Статистика</b>\n\n' +
    `Користувачів: ${st.users} (за добу +${st.usersToday}, за тиждень +${st.usersWeek})\n` +
    `Документів видано: ${st.docsDone} (за добу ${st.docsToday})\n` +
    `Платежів: ${st.payments}, виручка ${st.revenue} ⭐ (за добу ${st.revenueToday} ⭐)\n` +
    `Активних безлімітів: ${st.proUsers}, тариф «Бізнес»: ${st.bizUsers}, заблоковано: ${st.blocked}\n\n` +
    '<b>Воронка</b>\n' +
    `Почато заповнень: ${st.started}\nВидано безкоштовно: ${st.freeSessions}\nОплачено: ${st.paidSessions} (${conv}% від початих)`;
  await edit(chatId, mid, text, kb([[B('🔄 Оновити', 'adm:stats'), B('🏆 Топ документів', 'adm:top')], BACK]));
}

async function showTop(chatId, mid) {
  const rows = adminStats().topDocs;
  const lines = rows.length ? rows.map((r, i) => `${i + 1}. ${esc(getTemplate(r.doc_id)?.title || r.doc_id)} — ${r.n}`) : ['Поки немає виданих документів.'];
  await edit(chatId, mid, `<b>🏆 Топ документів</b>\n\n${lines.join('\n')}`, kb([[B('◀️ До статистики', 'adm:stats')], BACK]));
}

async function showUsers(chatId, mid) {
  const recent = recentUsers(10);
  const rows = recent.map((u) => [B(`${u.first_name || 'Без імені'}${u.username ? ` @${u.username}` : ''} · ${u.id}`.slice(0, 40), `adm:u:${u.id}`)]);
  rows.push([B('🔍 Знайти за ID або @username', 'adm:find')]);
  rows.push(BACK);
  await edit(chatId, mid, '<b>👥 Користувачі</b>\n\nЗнайдіть за ID або @username або оберіть з останніх:', kb(rows));
}

async function showUser(chatId, mid, id) {
  const u = getUser(id);
  if (!u) return edit(chatId, mid, 'Користувача не знайдено.', kb([BACK]));
  const sum = userSummary(id);
  const text =
    `<b>👤 ${esc(u.first_name || 'Без імені')}</b>${u.username ? ` @${esc(u.username)}` : ''}\n` +
    `ID: <code>${u.id}</code>\nРеєстрація: ${fmtDate(u.created_at)}\n` +
    `Безкоштовних документів: ${u.free_left}\nБезліміт: ${u.pro_until > Date.now() ? `до ${fmtDate(u.pro_until)}` : 'немає'}\n` +
    `Бізнес: ${u.biz_until > Date.now() ? `до ${fmtDate(u.biz_until)}` : 'немає'}\n` +
    `Документів отримано: ${sum.docs}\nОплат: ${sum.payments} на ${sum.revenue} ⭐\nЗапросив: ${sum.refs}\n` +
    (u.blocked ? '⛔ Заблоковано\n' : '');
  const rows = [
    [B('+1 документ', `adm:grant:${id}:1`), B('+5', `adm:grant:${id}:5`), B('Своє число', `adm:grantq:${id}`)],
    [B('Безліміт 7 дн.', `adm:pro:${id}:7`), B('30 дн.', `adm:pro:${id}:30`), B('365 дн.', `adm:pro:${id}:365`)],
    [B('Свій термін', `adm:proq:${id}`), B('Зняти безліміт', `adm:unpro:${id}`)],
    [B('💼 Бізнес 30 дн.', `adm:biz:${id}:30`), B('Свій термін', `adm:bizq:${id}`), B('Зняти бізнес', `adm:unbiz:${id}`)],
    [B('Обнулити безкоштовні', `adm:zero:${id}`), B(u.blocked ? 'Розблокувати' : 'Заблокувати', `adm:block:${id}`)],
    [B('✉️ Написати', `adm:msg:${id}`), B('◀️ До користувачів', 'adm:users')],
  ];
  await edit(chatId, mid, text, kb(rows));
}

async function showBroadcast(chatId, mid) {
  const rows = [
    [B(`Усім (${segmentCount('all')})`, 'adm:bc:all'), B(`Платним (${segmentCount('paid')})`, 'adm:bc:paid')],
    [B(`З безлімітом (${segmentCount('pro')})`, 'adm:bc:pro'), B(`З тарифом «Бізнес» (${segmentCount('biz')})`, 'adm:bc:biz')],
    BACK,
  ];
  await edit(chatId, mid, '<b>📢 Розсилка</b>\n\nКому відправимо?', kb(rows));
}

async function runBroadcast(chatId, mid, st) {
  if (!st || st.action !== 'broadcast_confirm') return showBroadcast(chatId, mid);
  clearAdminState(chatId);
  const ids = segmentIds(st.data.seg);
  let sent = 0;
  for (const id of ids) {
    try {
      await tg.sendMessage(id, st.data.text);
      sent++;
    } catch (e) {
      if (e.code === 403) setBlocked(id, true);
    }
    await sleep(40);
  }
  await edit(chatId, mid, `✅ Розсилку відправлено: ${sent} з ${ids.length}.`, kb([BACK]));
}

async function showPayments(chatId, mid) {
  const rows = recentPayments(10);
  const lines = rows.length
    ? rows.map(
        (p) =>
          `${fmtDateTime(p.created_at)} · ${p.username ? `@${esc(p.username)}` : p.chat_id} · ${KIND_LABELS[p.kind] || p.kind} · ${p.amount} ⭐${p.refunded ? ' (повернення)' : ''}`,
      )
    : ['Платежів поки немає.'];
  await edit(chatId, mid, `<b>💳 Останні платежі</b>\n\n${lines.join('\n')}`, kb([[B('↩️ Повернення', 'adm:refund'), B('📥 CSV', 'adm:csv')], BACK]));
}

async function sendCsv(chatId) {
  const rows = allPayments();
  const header = 'Дата;ID;Username;Тип;Сума;Charge ID;Повернення';
  const lines = rows.map((p) =>
    [fmtDateTime(p.created_at), p.chat_id, p.username || '', KIND_LABELS[p.kind] || p.kind, p.amount, p.charge_id, p.refunded ? 'так' : 'ні'].join(';'),
  );
  const csv = `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
  await tg.sendDocument(chatId, Buffer.from(csv, 'utf8'), `payments_${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv', {
    caption: `Платежів: ${rows.length}`,
  });
}

async function showSettings(chatId, mid) {
  const text =
    '<b>⚙️ Налаштування</b>\n\n' +
    `Ціна документа: ${priceDoc()} ⭐\nЦіна безліміту: ${pricePro()} ⭐\nЦіна тарифу «Бізнес»: ${priceBiz()} ⭐\nБезкоштовних документів новим: ${freeDocs()}\nТермін безліміту: ${config.proDays} днів\nТермін тарифу «Бізнес»: ${config.bizDays} днів\n\n` +
    'Натисніть на параметр, щоб змінити. Ціни на сайті оновлюються після <code>npm run publish</code>.';
  const rows = [
    [B('Ціна документа', 'adm:sk:price_doc'), B('Ціна безліміту', 'adm:sk:price_pro')],
    [B('Ціна «Бізнес»', 'adm:sk:price_biz'), B('Безкоштовних новим', 'adm:sk:free_docs')],
    BACK,
  ];
  await edit(chatId, mid, text, kb(rows));
}

async function showPromos(chatId, mid) {
  const rows = listPromos();
  const lines = rows.length
    ? rows.map((p) => `${p.active ? '🟢' : '⚪'} <code>${esc(p.code)}</code> — ${p.kind === 'docs' ? `${p.amount} док.` : `${p.amount} дн.`} · исп. ${p.uses}${p.max_uses ? `/${p.max_uses}` : ''}`)
    : ['Промокодів поки немає.'];
  const kbRows = rows
    .filter((p) => p.active)
    .slice(0, 6)
    .map((p) => [B(`Вимкнути ${p.code}`, `adm:poff:${p.code}`)]);
  kbRows.push([B('➕ Створити промокод', 'adm:pnew')]);
  kbRows.push(BACK);
  await edit(chatId, mid, `<b>🎟 Промокоди</b>\n\n${lines.join('\n')}`, kb(kbRows));
}

async function showLogs(chatId, mid) {
  let body = 'Помилок немає.';
  try {
    const lines = fs
      .readFileSync(path.join(config.root, 'bot.err.log'), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .slice(-15);
    if (lines.length) body = `<code>${esc(lines.join('\n').slice(-3000))}</code>`;
  } catch {
    body = 'Файл логів не знайдено.';
  }
  await edit(chatId, mid, `<b>🧾 Останні помилки</b>\n\n${body}`, kb([[B('🔄 Оновити', 'adm:logs')], BACK]));
}

export async function onAdminCallback(cq) {
  const chatId = cq.message.chat.id;
  const mid = cq.message.message_id;
  const parts = (cq.data || '').split(':');
  const section = parts[1];
  const a1 = parts[2];
  const a2 = parts[3];
  const st = getAdminState(chatId);
  clearAdminState(chatId);
  switch (section) {
    case 'menu':
      return showAdminMenu(chatId, mid);
    case 'stats':
      return showStats(chatId, mid);
    case 'top':
      return showTop(chatId, mid);
    case 'users':
      return showUsers(chatId, mid);
    case 'find':
      setAdminState(chatId, 'find_user', { msgId: mid });
      return edit(chatId, mid, 'Надішліть ID або @username користувача.', kb([CANCEL('adm:users')]));
    case 'u':
      return showUser(chatId, mid, Number(a1));
    case 'grant':
      grantDocs(Number(a1), Number(a2));
      return showUser(chatId, mid, Number(a1));
    case 'grantq':
      setAdminState(chatId, `grant_docs:${a1}`, { msgId: mid });
      return edit(chatId, mid, 'Скільки безкоштовних документів нарахувати? Надішліть число.', kb([CANCEL(`adm:u:${a1}`)]));
    case 'pro':
      grantPro(Number(a1), Number(a2));
      return showUser(chatId, mid, Number(a1));
    case 'proq':
      setAdminState(chatId, `pro_days:${a1}`, { msgId: mid });
      return edit(chatId, mid, 'На скільки днів видати безліміт? Надішліть число.', kb([CANCEL(`adm:u:${a1}`)]));
    case 'unpro':
      revokePro(Number(a1));
      return showUser(chatId, mid, Number(a1));
    case 'biz':
      grantBiz(Number(a1), Number(a2));
      return showUser(chatId, mid, Number(a1));
    case 'bizq':
      setAdminState(chatId, `biz_days:${a1}`, { msgId: mid });
      return edit(chatId, mid, 'На скільки днів видати тариф «Бізнес»? Надішліть число.', kb([CANCEL(`adm:u:${a1}`)]));
    case 'unbiz':
      revokeBiz(Number(a1));
      return showUser(chatId, mid, Number(a1));
    case 'zero':
      setFreeDocs(Number(a1), 0);
      return showUser(chatId, mid, Number(a1));
    case 'block': {
      const u = getUser(Number(a1));
      if (u) setBlocked(u.id, !u.blocked);
      return showUser(chatId, mid, Number(a1));
    }
    case 'msg':
      setAdminState(chatId, `msg:${a1}`, { msgId: mid });
      return edit(chatId, mid, 'Надішліть текст повідомлення — бот перешле його користувачу.', kb([CANCEL(`adm:u:${a1}`)]));
    case 'bcast':
      return showBroadcast(chatId, mid);
    case 'bc':
      setAdminState(chatId, `broadcast:${a1}`, { msgId: mid });
      return edit(chatId, mid, 'Надішліть текст розсилки. Спочатку бот надішле його вам для перевірки.', kb([CANCEL('adm:bcast')]));
    case 'bsend':
      return runBroadcast(chatId, mid, st);
    case 'pay':
      return showPayments(chatId, mid);
    case 'refund':
      setAdminState(chatId, 'refund', { msgId: mid });
      return edit(chatId, mid, 'Надішліть charge ID платежу.', kb([CANCEL('adm:pay')]));
    case 'csv':
      return sendCsv(chatId);
    case 'set':
      return showSettings(chatId, mid);
    case 'sk':
      setAdminState(chatId, `set:${a1}`, { msgId: mid });
      return edit(chatId, mid, `Надішліть нове значення: ${SET_LABELS[a1] || a1}.`, kb([CANCEL('adm:set')]));
    case 'promo':
      return showPromos(chatId, mid);
    case 'pnew':
      setAdminState(chatId, 'promo_code', { msgId: mid });
      return edit(chatId, mid, 'Надішліть код промокоду (латинські літери, цифри та дефіс, 3–20 символів) або слово «авто».', kb([CANCEL('adm:promo')]));
    case 'pk': {
      if (!st || st.action !== 'promo_kind') return showPromos(chatId, mid);
      setAdminState(chatId, 'promo_amount', { ...st.data, kind: a1 });
      return edit(
        chatId,
        mid,
        a1 === 'docs' ? 'Скільки безкоштовних документів дає промокод? Надішліть число.' : 'На скільки днів безліміту промокод? Надішліть число.',
        kb([CANCEL('adm:promo')]),
      );
    }
    case 'poff':
      disablePromo(a1);
      return showPromos(chatId, mid);
    case 'logs':
      return showLogs(chatId, mid);
    case 'close':
      clearAdminState(chatId);
      try {
        await tg.deleteMessage(chatId, mid);
      } catch {
        /* уже удалено */
      }
      return undefined;
    default:
      return showAdminMenu(chatId, mid);
  }
}

export async function onAdminText(chatId, text) {
  const st = getAdminState(chatId);
  if (!st) return false;
  const mid = st.data.msgId || null;
  const [action, arg] = st.action.split(':');
  const t = String(text).trim();

  if (action === 'find_user') {
    clearAdminState(chatId);
    const u = findUser(t);
    if (!u) {
      await edit(chatId, mid, 'Користувача не знайдено.', kb([[B('🔍 Шукати знову', 'adm:find')], [B('◀️ До користувачів', 'adm:users')]]));
      return true;
    }
    await showUser(chatId, mid, u.id);
    return true;
  }

  if (action === 'grant_docs' || action === 'pro_days' || action === 'biz_days') {
    const id = Number(arg);
    const n = parseInt(t, 10);
    const max = action === 'grant_docs' ? 1000 : 3650;
    if (!Number.isInteger(n) || n < 1 || n > max) {
      await edit(chatId, mid, `Потрібне число від 1 до ${max}.`, kb([CANCEL(`adm:u:${arg}`)]));
      return true;
    }
    clearAdminState(chatId);
    if (action === 'grant_docs') grantDocs(id, n);
    else if (action === 'biz_days') grantBiz(id, n);
    else grantPro(id, n);
    await showUser(chatId, mid, id);
    return true;
  }

  if (action === 'msg') {
    clearAdminState(chatId);
    try {
      await tg.sendMessage(Number(arg), t);
      await edit(chatId, mid, '✅ Повідомлення надіслано.', kb([[B('◀️ До користувача', `adm:u:${arg}`)]]));
    } catch (e) {
      await edit(chatId, mid, `Не вдалося надіслати: ${esc(e.message)}`, kb([[B('◀️ До користувача', `adm:u:${arg}`)]]));
    }
    return true;
  }

  if (action === 'broadcast') {
    const seg = arg;
    setAdminState(chatId, 'broadcast_confirm', { ...st.data, seg, text: t });
    try {
      await tg.sendMessage(chatId, t);
    } catch (e) {
      clearAdminState(chatId);
      await edit(chatId, mid, `Текст не надіслався: ${esc(e.message)}. Перевірте розмітку HTML.`, kb([CANCEL('adm:bcast')]));
      return true;
    }
    await edit(
      chatId,
      mid,
      `Тестове повідомлення надіслано вам вище 👆\n\nОтримувачів: ${segmentCount(seg)}. Відправити?`,
      kb([[B('✅ Відправити', 'adm:bsend'), B('❌ Скасувати', 'adm:bcast')]]),
    );
    return true;
  }

  if (action === 'refund') {
    clearAdminState(chatId);
    try {
      await tg.refundStarPayment(t);
      markRefunded(t);
      await edit(chatId, mid, '✅ Повернення оформлено.', kb([[B('◀️ До платежів', 'adm:pay')]]));
    } catch (e) {
      await edit(chatId, mid, `Не вдалося: ${esc(e.message)}`, kb([[B('◀️ К платежам', 'adm:pay')]]));
    }
    return true;
  }

  if (action === 'set') {
    const n = parseInt(t, 10);
    const limits = { price_doc: [1, 10000], price_pro: [1, 100000], price_biz: [1, 100000], free_docs: [0, 100] }[arg];
    if (!limits || !Number.isInteger(n) || n < limits[0] || n > limits[1]) {
      await edit(chatId, mid, `Потрібне число від ${limits ? limits[0] : 0} до ${limits ? limits[1] : 0}.`, kb([CANCEL('adm:set')]));
      return true;
    }
    clearAdminState(chatId);
    setSetting(arg, n);
    await showSettings(chatId, mid);
    return true;
  }

  if (action === 'promo_code') {
    const auto = ['авто', 'auto'].includes(t.toLowerCase());
    const code = auto ? randomCode() : t.toUpperCase();
    if (!/^[A-Z0-9-]{3,20}$/.test(code)) {
      await edit(chatId, mid, 'Код має містити 3–20 символів: латинські літери, цифри та дефіс.', kb([CANCEL('adm:promo')]));
      return true;
    }
    if (getPromo(code)) {
      await edit(chatId, mid, 'Такий код вже є.', kb([CANCEL('adm:promo')]));
      return true;
    }
    setAdminState(chatId, 'promo_kind', { ...st.data, code });
    await edit(
      chatId,
      mid,
      `Код: <code>${esc(code)}</code>\n\nЩо він дає?`,
      kb([[B('Безкоштовні документи', 'adm:pk:docs'), B('Дні безліміту', 'adm:pk:days')], CANCEL('adm:promo')]),
    );
    return true;
  }

  if (action === 'promo_amount') {
    const n = parseInt(t, 10);
    if (!Number.isInteger(n) || n < 1 || n > 1000) {
      await edit(chatId, mid, 'Потрібне число від 1 до 1000.', kb([CANCEL('adm:promo')]));
      return true;
    }
    setAdminState(chatId, 'promo_uses', { ...st.data, amount: n });
    await edit(chatId, mid, 'Скільки разів можна використати промокод? Надішліть число (0 — без обмежень).', kb([CANCEL('adm:promo')]));
    return true;
  }

  if (action === 'promo_uses') {
    const n = parseInt(t, 10);
    if (!Number.isInteger(n) || n < 0 || n > 100000) {
      await edit(chatId, mid, 'Потрібне число від 0 до 100000.', kb([CANCEL('adm:promo')]));
      return true;
    }
    clearAdminState(chatId);
    const p = createPromo({ code: st.data.code, kind: st.data.kind, amount: st.data.amount, maxUses: n });
    await edit(
      chatId,
      mid,
      `✅ Промокод створено\n\nКод: <code>${esc(p.code)}</code>\nДає: ${p.kind === 'docs' ? `${p.amount} безкоштовних документів` : `безліміт на ${p.amount} дн.`}\n` +
        `Використань: ${p.max_uses ? p.max_uses : 'без обмежень'}\n\nПосилання:\nhttps://t.me/${botUsername}?start=promo_${p.code}\n\n` +
        `Користувач також може ввести код командою /promo ${p.code}`,
      kb([[B('◀️ До промокодів', 'adm:promo')], BACK]),
    );
    return true;
  }

  clearAdminState(chatId);
  return false;
}
