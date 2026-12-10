const ONES_M = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const ONES_F = ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

export function plural(n, one, two, five) {
  const n100 = Math.abs(n) % 100;
  const n10 = n100 % 10;
  if (n100 > 10 && n100 < 20) return five;
  if (n10 > 1 && n10 < 5) return two;
  if (n10 === 1) return one;
  return five;
}

function chunk(n, ones) {
  const h = Math.floor(n / 100) % 10;
  const t = Math.floor(n / 10) % 10;
  const u = n % 10;
  const out = [];
  if (h) out.push(HUNDREDS[h]);
  if (t === 1) out.push(TEENS[u]);
  else {
    if (t) out.push(TENS[t]);
    if (u) out.push(ones[u]);
  }
  return out.join(' ');
}

export function numberInWords(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (n === 0) return 'ноль';
  const out = [];
  const b = Math.floor(n / 1e9);
  const m = Math.floor(n / 1e6) % 1000;
  const t = Math.floor(n / 1e3) % 1000;
  const r = n % 1000;
  if (b) out.push(chunk(b, ONES_M), plural(b, 'миллиард', 'миллиарда', 'миллиардов'));
  if (m) out.push(chunk(m, ONES_M), plural(m, 'миллион', 'миллиона', 'миллионов'));
  if (t) out.push(chunk(t, ONES_F), plural(t, 'тысяча', 'тысячи', 'тысяч'));
  if (r) out.push(chunk(r, ONES_M));
  return out.join(' ');
}

export function groupDigits(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function parseMoney(input) {
  const s = String(input ?? '').trim().toLowerCase().replace(/[\s ']/g, '').replace(',', '.');
  const m = s.match(/^(\d+(?:\.\d+)?)(к|k|тыс|тысяч|тысячи|млн|м|m)?\.?$/);
  if (!m) return null;
  let val = parseFloat(m[1]);
  if (m[2]) val *= /^(млн|м|m)$/.test(m[2]) ? 1e6 : 1e3;
  if (!Number.isFinite(val) || val <= 0) return null;
  return Math.round(val * 100) / 100;
}

export function parseNumber(input) {
  const s = String(input ?? '').trim().replace(/[\s ]/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const val = Number(s);
  return Number.isFinite(val) ? val : null;
}

export function moneyParts(n) {
  const rub = Math.floor(n + 1e-9);
  const kop = Math.round((n - rub) * 100);
  return { rub, kop, rubStr: groupDigits(rub), kopStr: String(kop).padStart(2, '0'), words: numberInWords(rub) };
}

export function sumText(n) {
  const p = moneyParts(n);
  return `${p.rubStr} (${p.words}) рублей ${p.kopStr} копеек`;
}

const pad = (n) => String(n).padStart(2, '0');

export function formatDate(dt) {
  return `${pad(dt.getDate())}.${pad(dt.getMonth() + 1)}.${dt.getFullYear()}`;
}

export function parseDate(input) {
  const s = String(input ?? '').trim().toLowerCase();
  if (['сегодня', 'today', 'сейчас'].includes(s)) return formatDate(new Date());
  const m = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})$/);
  if (!m) return null;
  let y = Number(m[3]);
  const mo = Number(m[2]);
  const d = Number(m[1]);
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return formatDate(dt);
}

export function splitDate(s) {
  const [d, m, y] = String(s).split('.').map(Number);
  return { d, m, y };
}

export function dateInWords(s) {
  const { d, m, y } = splitDate(s);
  return `«${d}» ${MONTHS_GEN[m - 1]} ${y} года`;
}

export function addMonths(s, months) {
  const { d, m, y } = splitDate(s);
  const dt = new Date(y, m - 1 + months, d);
  return formatDate(dt);
}

export function addDays(s, days) {
  const { d, m, y } = splitDate(s);
  const dt = new Date(y, m - 1, d + days);
  return formatDate(dt);
}

export function normalizeInn(input) {
  const d = String(input ?? '').replace(/\D/g, '');
  return /^\d{10}(\d{2})?$/.test(d) ? d : null;
}

export function normalizeDigits(input) {
  const d = String(input ?? '').replace(/\D/g, '');
  return d.length >= 4 && d.length <= 20 ? d : null;
}

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
