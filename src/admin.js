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
const CANCEL = (to) => [B('❌ Отмена', to)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SET_LABELS = { price_doc: 'цена документа', price_pro: 'цена безлимита', price_biz: 'цена тарифа «Бизнес»', free_docs: 'бесплатных документов новым' };
const KIND_LABELS = { doc: 'документ', pro: 'безлимит', biz: 'бизнес' };

let tg = null;
let botUsername = '';

export function initAdmin(ctx) {
  tg = ctx.tg;
  botUsername = ctx.botUsername || '';
}

export const isAdmin = (chatId) => config.adminIds.includes(chatId);

export const adminCommands = () => [
  { command: 'admin', description: 'Админ-панель' },
  { command: 'stats', description: 'Статистика' },
  { command: 'broadcast', description: 'Рассылка' },
  { command: 'refund', description: 'Возврат платежа' },
];

const fmtDate = (ts) => new Date(ts).toLocaleDateString('ru-RU');
const fmtDateTime = (ts) => new Date(ts).toLocaleString('ru-RU');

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
    [B('📊 Статистика', 'adm:stats'), B('👥 Пользователи', 'adm:users')],
    [B('📢 Рассылка', 'adm:bcast'), B('💳 Платежи', 'adm:pay')],
    [B('🎟 Промокоды', 'adm:promo'), B('⚙️ Настройки', 'adm:set')],
    [B('🧾 Логи', 'adm:logs'), B('❌ Закрыть', 'adm:close')],
  ];
  await edit(chatId, mid, '🛠 <b>Админ-панель</b>\n\nВыбери раздел:', kb(rows));
}

async function showStats(chatId, mid) {
  const st = adminStats();
  const conv = st.started ? ((st.paidSessions / st.started) * 100).toFixed(1) : '0';
  const text =
    '<b>📊 Статистика</b>\n\n' +
    `Пользователей: ${st.users} (за сутки +${st.usersToday}, за неделю +${st.usersWeek})\n` +
    `Страна: РФ ${st.lang.ru}, Украина ${st.lang.ua}\n` +
    `Документов выдано: ${st.docsDone} (за сутки ${st.docsToday})\n` +
    `Платежей: ${st.payments}, выручка ${st.revenue} ⭐ (за сутки ${st.revenueToday} ⭐)\n` +
    `Активных безлимитов: ${st.proUsers}, тариф «Бизнес»: ${st.bizUsers}, заблокировано: ${st.blocked}\n\n` +
    '<b>Воронка</b>\n' +
    `Начато заполнений: ${st.started}\nВыдано бесплатно: ${st.freeSessions}\nОплачено: ${st.paidSessions} (${conv}% от начатых)`;
  await edit(chatId, mid, text, kb([[B('🔄 Обновить', 'adm:stats'), B('🏆 Топ документов', 'adm:top')], BACK]));
}

async function showTop(chatId, mid) {
  const rows = adminStats().topDocs;
  const lines = rows.length ? rows.map((r, i) => `${i + 1}. ${esc(getTemplate(r.doc_id)?.title || r.doc_id)} — ${r.n}`) : ['Пока нет выданных документов.'];
  await edit(chatId, mid, `<b>🏆 Топ документов</b>\n\n${lines.join('\n')}`, kb([[B('◀️ К статистике', 'adm:stats')], BACK]));
}

async function showUsers(chatId, mid) {
  const recent = recentUsers(10);
  const rows = recent.map((u) => [B(`${u.first_name || 'Без имени'}${u.username ? ` @${u.username}` : ''} · ${u.id}`.slice(0, 40), `adm:u:${u.id}`)]);
  rows.push([B('🔍 Найти по ID или @username', 'adm:find')]);
  rows.push(BACK);
  await edit(chatId, mid, '<b>👥 Пользователи</b>\n\nНайди по ID или @username либо выбери из последних:', kb(rows));
}

async function showUser(chatId, mid, id) {
  const u = getUser(id);
  if (!u) return edit(chatId, mid, 'Пользователь не найден.', kb([BACK]));
  const sum = userSummary(id);
  const text =
    `<b>👤 ${esc(u.first_name || 'Без имени')}</b>${u.username ? ` @${esc(u.username)}` : ''}\n` +
    `ID: <code>${u.id}</code>\nСтрана: ${u.lang === 'ua' ? 'Украина' : 'РФ'}\nРегистрация: ${fmtDate(u.created_at)}\n` +
    `Бесплатных документов: ${u.free_left}\nБезлимит: ${u.pro_until > Date.now() ? `до ${fmtDate(u.pro_until)}` : 'нет'}\n` +
    `Бизнес: ${u.biz_until > Date.now() ? `до ${fmtDate(u.biz_until)}` : 'нет'}\n` +
    `Документов получено: ${sum.docs}\nОплат: ${sum.payments} на ${sum.revenue} ⭐\nПригласил: ${sum.refs}\n` +
    (u.blocked ? '⛔ Заблокирован\n' : '');
  const rows = [
    [B('+1 документ', `adm:grant:${id}:1`), B('+5', `adm:grant:${id}:5`), B('Своё число', `adm:grantq:${id}`)],
    [B('Безлимит 7 дн.', `adm:pro:${id}:7`), B('30 дн.', `adm:pro:${id}:30`), B('365 дн.', `adm:pro:${id}:365`)],
    [B('Свой срок', `adm:proq:${id}`), B('Снять безлимит', `adm:unpro:${id}`)],
    [B('💼 Бизнес 30 дн.', `adm:biz:${id}:30`), B('Свой срок', `adm:bizq:${id}`), B('Снять бизнес', `adm:unbiz:${id}`)],
    [B('Обнулить бесплатные', `adm:zero:${id}`), B(u.blocked ? 'Разблокировать' : 'Заблокировать', `adm:block:${id}`)],
    [B('✉️ Написать', `adm:msg:${id}`), B('◀️ К пользователям', 'adm:users')],
  ];
  await edit(chatId, mid, text, kb(rows));
}

async function showBroadcast(chatId, mid) {
  const rows = [
    [B(`Всем (${segmentCount('all')})`, 'adm:bc:all'), B(`РФ (${segmentCount('ru')})`, 'adm:bc:ru')],
    [B(`Украина (${segmentCount('ua')})`, 'adm:bc:ua'), B(`Платным (${segmentCount('paid')})`, 'adm:bc:paid')],
    [B(`С безлимитом (${segmentCount('pro')})`, 'adm:bc:pro'), B(`С тарифом «Бизнес» (${segmentCount('biz')})`, 'adm:bc:biz')],
    BACK,
  ];
  await edit(chatId, mid, '<b>📢 Рассылка</b>\n\nКому отправим?', kb(rows));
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
  await edit(chatId, mid, `✅ Рассылка отправлена: ${sent} из ${ids.length}.`, kb([BACK]));
}

async function showPayments(chatId, mid) {
  const rows = recentPayments(10);
  const lines = rows.length
    ? rows.map(
        (p) =>
          `${fmtDateTime(p.created_at)} · ${p.username ? `@${esc(p.username)}` : p.chat_id} · ${KIND_LABELS[p.kind] || p.kind} · ${p.amount} ⭐${p.refunded ? ' (возврат)' : ''}`,
      )
    : ['Платежей пока нет.'];
  await edit(chatId, mid, `<b>💳 Последние платежи</b>\n\n${lines.join('\n')}`, kb([[B('↩️ Возврат', 'adm:refund'), B('📥 CSV', 'adm:csv')], BACK]));
}

async function sendCsv(chatId) {
  const rows = allPayments();
  const header = 'Дата;ID;Username;Тип;Сумма;Charge ID;Возврат';
  const lines = rows.map((p) =>
    [fmtDateTime(p.created_at), p.chat_id, p.username || '', KIND_LABELS[p.kind] || p.kind, p.amount, p.charge_id, p.refunded ? 'да' : 'нет'].join(';'),
  );
  const csv = `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
  await tg.sendDocument(chatId, Buffer.from(csv, 'utf8'), `payments_${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv', {
    caption: `Платежей: ${rows.length}`,
  });
}

async function showSettings(chatId, mid) {
  const text =
    '<b>⚙️ Настройки</b>\n\n' +
    `Цена документа: ${priceDoc()} ⭐\nЦена безлимита: ${pricePro()} ⭐\nЦена тарифа «Бизнес»: ${priceBiz()} ⭐\nБесплатных документов новым: ${freeDocs()}\nСрок безлимита: ${config.proDays} дней\nСрок тарифа «Бизнес»: ${config.bizDays} дней\n\n` +
    'Нажми на параметр, чтобы изменить. Цены на сайте обновляются после <code>npm run publish</code>.';
  const rows = [
    [B('Цена документа', 'adm:sk:price_doc'), B('Цена безлимита', 'adm:sk:price_pro')],
    [B('Цена «Бизнес»', 'adm:sk:price_biz'), B('Бесплатных новым', 'adm:sk:free_docs')],
    BACK,
  ];
  await edit(chatId, mid, text, kb(rows));
}

async function showPromos(chatId, mid) {
  const rows = listPromos();
  const lines = rows.length
    ? rows.map((p) => `${p.active ? '🟢' : '⚪'} <code>${esc(p.code)}</code> — ${p.kind === 'docs' ? `${p.amount} док.` : `${p.amount} дн.`} · исп. ${p.uses}${p.max_uses ? `/${p.max_uses}` : ''}`)
    : ['Промокодов пока нет.'];
  const kbRows = rows
    .filter((p) => p.active)
    .slice(0, 6)
    .map((p) => [B(`Отключить ${p.code}`, `adm:poff:${p.code}`)]);
  kbRows.push([B('➕ Создать промокод', 'adm:pnew')]);
  kbRows.push(BACK);
  await edit(chatId, mid, `<b>🎟 Промокоды</b>\n\n${lines.join('\n')}`, kb(kbRows));
}

async function showLogs(chatId, mid) {
  let body = 'Ошибок нет.';
  try {
    const lines = fs
      .readFileSync(path.join(config.root, 'bot.err.log'), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .slice(-15);
    if (lines.length) body = `<code>${esc(lines.join('\n').slice(-3000))}</code>`;
  } catch {
    body = 'Файл логов не найден.';
  }
  await edit(chatId, mid, `<b>🧾 Последние ошибки</b>\n\n${body}`, kb([[B('🔄 Обновить', 'adm:logs')], BACK]));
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
      return edit(chatId, mid, 'Отправь ID или @username пользователя.', kb([CANCEL('adm:users')]));
    case 'u':
      return showUser(chatId, mid, Number(a1));
    case 'grant':
      grantDocs(Number(a1), Number(a2));
      return showUser(chatId, mid, Number(a1));
    case 'grantq':
      setAdminState(chatId, `grant_docs:${a1}`, { msgId: mid });
      return edit(chatId, mid, 'Сколько бесплатных документов начислить? Отправь число.', kb([CANCEL(`adm:u:${a1}`)]));
    case 'pro':
      grantPro(Number(a1), Number(a2));
      return showUser(chatId, mid, Number(a1));
    case 'proq':
      setAdminState(chatId, `pro_days:${a1}`, { msgId: mid });
      return edit(chatId, mid, 'На сколько дней выдать безлимит? Отправь число.', kb([CANCEL(`adm:u:${a1}`)]));
    case 'unpro':
      revokePro(Number(a1));
      return showUser(chatId, mid, Number(a1));
    case 'biz':
      grantBiz(Number(a1), Number(a2));
      return showUser(chatId, mid, Number(a1));
    case 'bizq':
      setAdminState(chatId, `biz_days:${a1}`, { msgId: mid });
      return edit(chatId, mid, 'На сколько дней выдать тариф «Бизнес»? Отправь число.', kb([CANCEL(`adm:u:${a1}`)]));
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
      return edit(chatId, mid, 'Отправь текст сообщения — бот перешлёт его пользователю.', kb([CANCEL(`adm:u:${a1}`)]));
    case 'bcast':
      return showBroadcast(chatId, mid);
    case 'bc':
      setAdminState(chatId, `broadcast:${a1}`, { msgId: mid });
      return edit(chatId, mid, 'Отправь текст рассылки. Сначала бот пришлёт его тебе для проверки.', kb([CANCEL('adm:bcast')]));
    case 'bsend':
      return runBroadcast(chatId, mid, st);
    case 'pay':
      return showPayments(chatId, mid);
    case 'refund':
      setAdminState(chatId, 'refund', { msgId: mid });
      return edit(chatId, mid, 'Отправь charge ID платежа.', kb([CANCEL('adm:pay')]));
    case 'csv':
      return sendCsv(chatId);
    case 'set':
      return showSettings(chatId, mid);
    case 'sk':
      setAdminState(chatId, `set:${a1}`, { msgId: mid });
      return edit(chatId, mid, `Отправь новое значение: ${SET_LABELS[a1] || a1}.`, kb([CANCEL('adm:set')]));
    case 'promo':
      return showPromos(chatId, mid);
    case 'pnew':
      setAdminState(chatId, 'promo_code', { msgId: mid });
      return edit(chatId, mid, 'Отправь код промокода (латинские буквы, цифры и дефис, 3–20 символов) или слово «авто».', kb([CANCEL('adm:promo')]));
    case 'pk': {
      if (!st || st.action !== 'promo_kind') return showPromos(chatId, mid);
      setAdminState(chatId, 'promo_amount', { ...st.data, kind: a1 });
      return edit(
        chatId,
        mid,
        a1 === 'docs' ? 'Сколько бесплатных документов даёт промокод? Отправь число.' : 'На сколько дней безлимита промокод? Отправь число.',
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
      await edit(chatId, mid, 'Пользователь не найден.', kb([[B('🔍 Искать снова', 'adm:find')], [B('◀️ К пользователям', 'adm:users')]]));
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
      await edit(chatId, mid, `Нужно число от 1 до ${max}.`, kb([CANCEL(`adm:u:${arg}`)]));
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
      await edit(chatId, mid, '✅ Сообщение отправлено.', kb([[B('◀️ К пользователю', `adm:u:${arg}`)]]));
    } catch (e) {
      await edit(chatId, mid, `Не удалось отправить: ${esc(e.message)}`, kb([[B('◀️ К пользователю', `adm:u:${arg}`)]]));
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
      await edit(chatId, mid, `Текст не отправился: ${esc(e.message)}. Проверь разметку HTML.`, kb([CANCEL('adm:bcast')]));
      return true;
    }
    await edit(
      chatId,
      mid,
      `Тестовое сообщение отправлено тебе выше 👆\n\nПолучателей: ${segmentCount(seg)}. Отправить?`,
      kb([[B('✅ Отправить', 'adm:bsend'), B('❌ Отмена', 'adm:bcast')]]),
    );
    return true;
  }

  if (action === 'refund') {
    clearAdminState(chatId);
    try {
      await tg.refundStarPayment(t);
      markRefunded(t);
      await edit(chatId, mid, '✅ Возврат оформлен.', kb([[B('◀️ К платежам', 'adm:pay')]]));
    } catch (e) {
      await edit(chatId, mid, `Не удалось: ${esc(e.message)}`, kb([[B('◀️ К платежам', 'adm:pay')]]));
    }
    return true;
  }

  if (action === 'set') {
    const n = parseInt(t, 10);
    const limits = { price_doc: [1, 10000], price_pro: [1, 100000], price_biz: [1, 100000], free_docs: [0, 100] }[arg];
    if (!limits || !Number.isInteger(n) || n < limits[0] || n > limits[1]) {
      await edit(chatId, mid, `Нужно число от ${limits ? limits[0] : 0} до ${limits ? limits[1] : 0}.`, kb([CANCEL('adm:set')]));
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
      await edit(chatId, mid, 'Код должен содержать 3–20 символов: латинские буквы, цифры и дефис.', kb([CANCEL('adm:promo')]));
      return true;
    }
    if (getPromo(code)) {
      await edit(chatId, mid, 'Такой код уже есть.', kb([CANCEL('adm:promo')]));
      return true;
    }
    setAdminState(chatId, 'promo_kind', { ...st.data, code });
    await edit(
      chatId,
      mid,
      `Код: <code>${esc(code)}</code>\n\nЧто он даёт?`,
      kb([[B('Бесплатные документы', 'adm:pk:docs'), B('Дни безлимита', 'adm:pk:days')], CANCEL('adm:promo')]),
    );
    return true;
  }

  if (action === 'promo_amount') {
    const n = parseInt(t, 10);
    if (!Number.isInteger(n) || n < 1 || n > 1000) {
      await edit(chatId, mid, 'Нужно число от 1 до 1000.', kb([CANCEL('adm:promo')]));
      return true;
    }
    setAdminState(chatId, 'promo_uses', { ...st.data, amount: n });
    await edit(chatId, mid, 'Сколько раз можно использовать промокод? Отправь число (0 — без ограничений).', kb([CANCEL('adm:promo')]));
    return true;
  }

  if (action === 'promo_uses') {
    const n = parseInt(t, 10);
    if (!Number.isInteger(n) || n < 0 || n > 100000) {
      await edit(chatId, mid, 'Нужно число от 0 до 100000.', kb([CANCEL('adm:promo')]));
      return true;
    }
    clearAdminState(chatId);
    const p = createPromo({ code: st.data.code, kind: st.data.kind, amount: st.data.amount, maxUses: n });
    await edit(
      chatId,
      mid,
      `✅ Промокод создан\n\nКод: <code>${esc(p.code)}</code>\nДаёт: ${p.kind === 'docs' ? `${p.amount} бесплатных документов` : `безлимит на ${p.amount} дн.`}\n` +
        `Использований: ${p.max_uses ? p.max_uses : 'без ограничений'}\n\nСсылка:\nhttps://t.me/${botUsername}?start=promo_${p.code}\n\n` +
        `Пользователь также может ввести код командой /promo ${p.code}`,
      kb([[B('◀️ К промокодам', 'adm:promo')], BACK]),
    );
    return true;
  }

  clearAdminState(chatId);
  return false;
}
