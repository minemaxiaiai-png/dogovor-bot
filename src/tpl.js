import { sumText, dateInWords, groupDigits, plural, addMonths as fmtAddMonths } from './format.js';

export const BLANK = '__BLANK__';
export const has = (x) => x !== undefined && x !== null && x !== '' && x !== BLANK && x !== '-';

export const H = (text) => ({ t: 'h', text });
export const P = (text, opts = {}) => ({ t: 'p', text, ...opts });
export const C = (text) => ({ t: 'p', text, center: true });
export const UL = (items) => ({ t: 'ul', items });
export const ROW = (left, right) => ({ t: 'row', left, right });
export const TABLE = (rows, widths) => ({ t: 'table', rows, widths });
export const SIGN = (parties) => ({ t: 'sign', parties });
export const PB = () => ({ t: 'pb' });

export function sum(n) {
  if (!has(n)) return '______________ (________________________) рублей ___ копеек';
  return sumText(Number(n));
}

export function dateWords(s) {
  if (!has(s)) return '«___» ______________ 20___ года';
  return dateInWords(s);
}

export function num(n, unit = '') {
  if (!has(n)) return '__________' + (unit ? ` ${unit}` : '');
  return groupDigits(Number(n)) + (unit ? ` ${unit}` : '');
}

export function txt(x, fallback = '______________') {
  return has(x) ? String(x) : fallback;
}

export function years(n) {
  if (!has(n)) return '______';
  return `${n} ${plural(Number(n), 'год', 'года', 'лет')}`;
}

export function months(n) {
  if (!has(n)) return '______';
  return `${n} ${plural(Number(n), 'месяц', 'месяца', 'месяцев')}`;
}

export function addMonths(s, months) {
  if (!has(s)) return BLANK;
  return fmtAddMonths(s, months);
}

export function daysBetween(a, b) {
  if (!has(a) || !has(b)) return BLANK;
  const [d1, m1, y1] = String(a).split('.').map(Number);
  const [d2, m2, y2] = String(b).split('.').map(Number);
  const diff = (new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000;
  return Number.isFinite(diff) ? Math.round(diff) : BLANK;
}

export function finalize(blocks) {
  const rep = (s) => String(s).split(BLANK).join('______________');
  return blocks.map((b) => {
    if (b.t === 'ul') return { ...b, items: b.items.map(rep) };
    if (b.t === 'row') return { ...b, left: rep(b.left), right: rep(b.right) };
    if (b.t === 'table') return { ...b, rows: b.rows.map((r) => r.map(rep)) };
    if (b.t === 'sign') return { ...b, parties: b.parties.map((p) => ({ ...p, name: rep(p.name) })) };
    if (b.text !== undefined) return { ...b, text: rep(b.text) };
    return b;
  });
}

export function blankValues(doc) {
  const first = {};
  for (const f of doc.fields) {
    if (f.type === 'choice' && f.options?.length) first[f.key] = f.options[0].value;
  }
  return new Proxy(first, { get: (target, key) => (key in target ? target[key] : BLANK) });
}

export const fCity = () => ({ key: 'city', type: 'text', label: 'Город', hint: 'г. Москва' });
export const fDate = (label = 'Дата подписания документа') => ({ key: 'date', type: 'date', label, hint: 'ДД.ММ.ГГГГ или «сегодня»' });
export const fVat = () => ({
  key: 'vat',
  type: 'choice',
  label: 'НДС',
  options: [
    { value: 'none', label: 'НДС не облагается (УСН / самозанятый)' },
    { value: 'incl', label: 'В том числе НДС 20%' },
    { value: 'extra', label: 'Сверх НДС 20%' },
  ],
});
export const vatText = (v) => (v.vat === 'incl' ? 'в том числе НДС 20%' : v.vat === 'extra' ? 'сверх НДС 20%' : 'НДС не облагается');

const TYPE_LABEL = { fiz: 'Физическое лицо', ip: 'ИП', org: 'ООО / организация' };

export function partyFields(p, role, opts = {}) {
  const types = opts.types || ['fiz', 'ip', 'org'];
  const fizOnly = types.length === 1 && types[0] === 'fiz';
  const isFiz = (v) => fizOnly || v[`${p}_type`] === 'fiz';
  const isBiz = (v) => !fizOnly && !isFiz(v);
  const isOrg = (v) => !fizOnly && v[`${p}_type`] === 'org';
  const f = [];
  if (!fizOnly) {
    f.push({
      key: `${p}_type`,
      type: 'choice',
      label: `Кто будет стороной «${role}»?`,
      options: types.map((t) => ({ value: t, label: TYPE_LABEL[t] })),
    });
  }
  f.push({
    key: p,
    type: 'text',
    label: (v) => (isFiz(v) ? `ФИО полностью — «${role}»` : `Наименование — «${role}»`),
    hint: (v) => (isFiz(v) ? 'Иванов Иван Иванович' : 'ИП Иванов Иван Иванович или ООО «Ромашка»'),
  });
  f.push({
    key: `${p}_pass`,
    type: 'text',
    when: isFiz,
    label: `Паспорт — «${role}»`,
    hint: 'серия 45 12, № 345678, выдан ОВД Пресненского р-на г. Москвы 12.03.2015, код 770-001',
  });
  f.push({ key: `${p}_inn`, type: 'inn', when: isBiz, label: `ИНН — «${role}»`, hint: '10 или 12 цифр' });
  f.push({ key: `${p}_ogrn`, type: 'text', when: isBiz, required: false, label: `ОГРН / ОГРНИП — «${role}»`, hint: 'необязательно' });
  f.push({
    key: `${p}_sign`,
    type: 'text',
    when: isOrg,
    label: `Кто подписывает от «${role}» и на каком основании`,
    hint: 'Иванов Иван Иванович, на основании Устава',
  });
  f.push({
    key: `${p}_addr`,
    type: 'text',
    label: (v) => (isFiz(v) ? `Адрес регистрации — «${role}»` : `Юридический адрес — «${role}»`),
    hint: 'г. Москва, ул. Ленина, д. 1, кв. 10',
  });
  return f;
}

export function partyText(v, p, role) {
  const type = v[`${p}_type`];
  const name = v[p];
  const addr = v[`${p}_addr`];
  if (type === 'ip' || type === 'org') {
    const ogrn = has(v[`${p}_ogrn`]) ? `, ОГРН${type === 'ip' ? 'ИП' : ''} ${v[`${p}_ogrn`]}` : '';
    const rep = type === 'org' ? `, от имени которого действует ${v[`${p}_sign`]}` : ', зарегистрированный в качестве индивидуального предпринимателя';
    return `${name}, ИНН ${v[`${p}_inn`]}${ogrn}, адрес: ${addr}${rep}, далее — «${role}»`;
  }
  return `${name}, паспорт: ${v[`${p}_pass`]}, зарегистрированный(ая) по адресу: ${addr}, далее — «${role}»`;
}

export function signer(v, p) {
  const type = v[`${p}_type`];
  if (type === 'org') return String(v[`${p}_sign`]).split(',')[0].trim();
  return v[p];
}
