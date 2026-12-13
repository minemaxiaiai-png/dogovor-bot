/*
 * Логіка вікна форми. Файл розбитий навмисно: спершу чисті функції, які
 * перевіряються тестами бота без браузера, потім уже робота з DOM і Telegram.
 * Чисті функції повторюють правила src/webapp.mjs — інакше попередній перегляд
 * у вікні брехав би тому, що насправді створить бот.
 */
(() => {
  const VERSION = 1;
  const EVERY = { fast: 300000, normal: 900000, hour: 3600000, slow: 21600000, day: 86400000 };
  const EVERY_LABEL = { fast: '5 хв', normal: '15 хв', hour: '1 год', slow: '6 год', day: 'доба' };
  const FRESH = { day: 86400000, d3: 259200000, d7: 604800000, d30: 2592000000 };
  const FRESH_LABEL = { day: 'за добу', d3: '3 дні', d7: '7 днів', d30: 'місяць' };
  const PRICE_MAX = 50000000;
  const WID = /^w\d{1,6}$/;

  const MULT = {
    'тис': 1000, 'тыс': 1000, 'к': 1000, 'k': 1000, 'thousand': 1000, 'т': 1000,
    'м': 1000000, 'm': 1000000, 'млн': 1000000, 'mln': 1000000, 'million': 1000000,
  };
  // Довгі спочатку: «1,5тис» не повинно зʼїдатись як «1,5т» і залишати «ис».
  const SUF = Object.keys(MULT)
    .sort((a, b) => b.length - a.length)
    .join('|');
  const MONEY_RE = new RegExp(`^(\\d[\\d .,]*)\\s*(?:(${SUF}))?$`, 'u');

  // «9 500», «1,5тис», «3к», «12 000 грн» → 9500 / 1500 / 3000 / 12000 — ті самі правила, що parseNum у бота.
  const money = (raw) => {
    const s = String(raw == null ? '' : raw)
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
      // ₴ — це U+20B4, не U+20BA: з помилкою в коді поле «₴850» лишалося нерозбірливим.
      .replace(/[\u00a0\u202f\u20b4$\u20ac]/g, ' ')
      // Валюту зрізаємо без меж слова: \b кирилиці все одно не бере.
      .replace(/(?:грн|гривень|гривні|гривня|uah|usd|eur)/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    // Порожньо й «0» у полі — це «не вказано», а не помилка: поле лишилося на екрані.
    if (!s || /^[\s.,0]+$/.test(s)) return null;
    const m = s.match(MONEY_RE);
    if (!m) return null;
    let digits = m[1].replace(/ /g, '');
    // 2 000 і 2.000 — тисячі; 1,5 — дріб.
    if (/,/.test(digits) && !/,\d{3}$/.test(digits)) digits = digits.replace(',', '.');
    else digits = digits.replace(/[.,]/g, '');
    let n = Number(digits);
    if (!isFinite(n) || n <= 0) return null;
    if (m[2]) n *= MULT[m[2]] || 1;
    n = Math.round(n * 100) / 100;
    return n > PRICE_MAX ? null : n;
  };

  const clean = (v, n) =>
    String(v == null ? '' : v)
      .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, n || 120);

  const letters = (s) => (String(s || '').match(/[\p{L}\p{N}]/gu) || []).length;
  const round = (n) => Math.round(n);

  // slug і параметри — ті самі, що в intent.mjs: побачене у вікні = реальний пошук на OLX.
  const slug = (q) =>
    encodeURIComponent(
      String(q || '')
        .toLowerCase()
        .replace(/[\u00ab\u00bb"'`]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '')
    );

  const olxUrl = (f) => {
    const q = clean(f.q, 120);
    if (!letters(q)) return '';
    let min = money(f.min);
    let max = money(f.max);
    if (min && max && min > max) [min, max] = [max, min];
    const params = [];
    if (min) params.push(`search[filter_float_price:from]=${round(min)}`);
    if (max) params.push(`search[filter_float_price:to]=${round(max)}`);
    if (f.state) params.push('search[filter_enum_state][0]=new');
    return 'https://www.olx.ua/uk/list/q-' + slug(q) + '/' + (params.length ? '?' + params.join('&') : '');
  };

  const isOlxLink = (v) => {
    const u = clean(v, 500).replace(/\s/g, '');
    return /^https?:\/\/(www\.)?olx\.[a-z]{2,4}\//i.test(u) ? u : '';
  };

  // Значення з адресі вікна: кнопка «переробити» приносить поточні поля точки.
  const parseParams = (search, startParam) => {
    const out = {};
    const src = [];
    [search, startParam].forEach((raw) => {
      if (!raw) return;
      try {
        src.push(new URLSearchParams(String(raw).replace(/^[?#&]+/, '')));
      } catch (e) {}
    });
    const KEYS = ['id', 'mode', 'q', 'url', 'label', 'min', 'max', 'mine', 'fresh', 'every', 'state'];
    src.forEach((p) => {
      KEYS.forEach((k) => {
        const v = p.get(k);
        if (v !== null && v !== '' && out[k] === undefined) out[k] = clean(v, k === 'url' ? 500 : 120);
      });
    });
    if (out.mode !== 'search' && out.mode !== 'link') out.mode = out.url && !out.q ? 'link' : 'search';
    if (!WID.test(out.id || '')) delete out.id;
    if (out.state !== undefined) out.state = out.state === '1' || out.state === 'true';
    return out;
  };

  const blank = () => ({ v: VERSION, mode: 'search', q: '', url: '', label: '', mine: '', min: '', max: '', fresh: 'd3', every: 'normal', state: false, id: '' });

  const errors = (f) => {
    const e = {};
    if (f.mode === 'link') {
      if (!isOlxLink(f.url)) e.url = 'Потрібне посилання саме на olx.ua — з адресом сайту на початку.';
    } else if (letters(f.q) < 2) {
      e.q = 'Впиши, що шукати, напр. «перфоратор makita».';
    }
    ['mine', 'min', 'max'].forEach((k) => {
      if (clean(f[k], 24) && money(f[k]) === null) e[k] = 'Це поле — число в гривнях, напр. 949.';
    });
    if (f.every && !EVERY[f.every]) e.every = 'Такого інтервалу немає — обери з кнопок.';
    return e;
  };

  // Готовий задум: рядки почищені, ціни — числами, порожнє в бота не їде взагалі.
  const payload = (f) => {
    const bad = errors(f);
    if (bad.q || bad.url || bad.mine || bad.min || bad.max || bad.every) return null;
    const p = { v: VERSION, mode: f.mode === 'link' ? 'link' : 'search' };
    if (WID.test(f.id || '')) p.id = f.id;
    if (p.mode === 'link') {
      p.url = isOlxLink(f.url);
      const lab = clean(f.label, 60);
      if (lab) p.label = lab;
      // Рамку ціни тут уже задає саме посилання, а вікно свіжості й стан — ні, тому вони їдуть.
      if (FRESH[f.fresh]) p.fresh = f.fresh;
      if (f.state) p.state = true;
    } else {
      p.q = clean(f.q, 120);
      if (money(f.min) !== null) p.min = money(f.min);
      if (money(f.max) !== null) p.max = money(f.max);
      if (FRESH[f.fresh]) p.fresh = f.fresh;
      if (f.state) p.state = true;
    }
    if (money(f.mine) !== null) p.mine = money(f.mine);
    if (EVERY[f.every]) p.every = f.every;
    if (p.min && p.max && p.min > p.max) [p.min, p.max] = [p.max, p.min];
    return p;
  };

  const hr = (n) => {
    const v = money(n);
    return v === null ? '' : String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' \u20B4';
  };

  // Рядок «що вийде» — тими самими словами, що й у листі бота, і жива адреса пошуку.
  const preview = (f) => {
    if (f.mode === 'link') {
      const u = isOlxLink(f.url);
      return {
        text: u
          ? `${clean(f.label, 60) || 'Точка за посиланням'} · OLX${money(f.mine) !== null ? ` · твоя ${hr(f.mine)}` : ''}`
          : 'Встав посилання на оголошення чи пошук OLX — назву для себе можна додати нижче.',
        url: u,
      };
    }
    const q = clean(f.q, 120);
    if (!letters(q)) return { text: 'Впиши хоч одне слово назвою товару…', url: '' };
    let lo = money(f.min);
    let hi = money(f.max);
    if (lo && hi && lo > hi) [lo, hi] = [hi, lo];
    const bits = [q];
    if (lo || hi) bits.push(`${lo ? hr(lo) : 'будь-яка'} — ${hi ? hr(hi) : 'без стелі'}`);
    if (f.state) bits.push('лише новий стан');
    if (FRESH[f.fresh]) bits.push('свіже: ' + FRESH_LABEL[f.fresh]);
    if (EVERY[f.every]) bits.push('раз на ' + EVERY_LABEL[f.every]);
    if (money(f.mine) !== null) bits.push('твоя ' + hr(f.mine));
    return { text: bits.join(' · '), url: olxUrl({ q, min: lo, max: hi, state: f.state }) };
  };

  // Рядок для чата, якщо вікно відкрилось поза Telegram: бот розуміє вільну фразу.
  const asChatText = (p) => {
    if (p.mode === 'link') return `/add ${p.url}${p.label ? ' ' + p.label : ''}`;
    const bits = [p.q];
    if (p.min || p.max) bits.push(`${p.min ? 'від ' + p.min : ''}${p.max ? (p.min ? ' до ' : 'до ') + p.max : ''}`.trim());
    if (p.state) bits.push('тільки нові');
    return '/search ' + bits.filter(Boolean).join(' ');
  };

  const pure = {
    VERSION, EVERY, EVERY_LABEL, FRESH, FRESH_LABEL, money, clean, letters, slug, olxUrl, isOlxLink,
    parseParams, blank, errors, payload, preview, hr, asChatText,
  };
  globalThis.__app = pure;

  const doc = globalThis.document;
  if (!doc) return;

  const tg = globalThis.Telegram ? globalThis.Telegram.WebApp : null;
  const STORE = 'pricebot.form.v1';
  let f = blank();
  const touched = {};

  const el = {};
  ['title', 'warn', 'modes', 'pane-search', 'pane-link', 'card-frame', 'q', 'url', 'label', 'mine', 'min', 'max', 'state',
    'preview-line', 'preview-url', 'send', 'reset', 'done', 'done-title', 'done-text',
    'e-q', 'e-url', 'e-mine', 'e-min', 'e-every', 'q-chips', 'frame-chips', 'fresh-chips', 'every-chips'].forEach((id) => {
    el[id] = doc.getElementById(id);
  });

  const SUGGEST = ['айфон 8', 'перфоратор makita 800-1500', 'інвертор 5 кВт до 20тис', 'дитячий велосипед', 'термос 1 л'];
  const FRESH_ORDER = ['day', 'd3', 'd7', 'd30'];
  const EVERY_ORDER = ['fast', 'normal', 'hour', 'slow', 'day'];

  const tap = (kind) => {
    try {
      const h = tg && tg.HapticFeedback;
      if (h && h.impactOccurred) h.impactOccurred(kind || 'light');
    } catch (e) {}
  };
  const buzz = (type) => {
    try {
      const h = tg && tg.HapticFeedback;
      if (h && h.notificationOccurred) h.notificationOccurred(type);
    } catch (e) {}
  };

  const chip = (text, sub) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = text;
    if (sub) {
      const k = doc.createElement('span');
      k.className = 'k';
      k.textContent = sub;
      b.appendChild(doc.createElement('br'));
      b.appendChild(k);
    }
    return b;
  };

  const mount = (host, items, current, choose) => {
    if (!host) return;
    host.textContent = '';
    items.forEach((it) => {
      const b = chip(it.text, it.sub);
      b.setAttribute('aria-pressed', current() === it.value ? 'true' : 'false');
      b.addEventListener('click', () => {
        choose(it.value);
        tap('light');
        render();
      });
      host.appendChild(b);
    });
  };

  // Швидкі рамки від своєї ціни — саме заради цього продавець і відкриває це вікно.
  const frameChips = () => {
    const host = el['frame-chips'];
    if (!host) return;
    const mine = money(f.mine);
    const out = mine === null
      ? [
          { text: 'до 500', set: { min: '', max: '500' } },
          { text: '500–2000', set: { min: '500', max: '2000' } },
          { text: '2000–10000', set: { min: '2000', max: '10000' } },
          { text: 'від 10000', set: { min: '10000', max: '' } },
        ]
      : [
          { text: 'дешевші за мою', sub: 'до ' + hr(mine - 1), set: { min: '', max: String(mine - 1) } },
          { text: '−10%', sub: hr(Math.round(mine * 0.9)), set: { min: '', max: String(Math.round(mine * 0.9)) } },
          { text: '±20%', sub: `${hr(Math.round(mine * 0.8))} – ${hr(Math.round(mine * 1.2))}`, set: { min: String(Math.round(mine * 0.8)), max: String(Math.round(mine * 1.2)) } },
          { text: 'без рамки', sub: 'уся видача', set: { min: '', max: '' } },
        ];
    host.textContent = '';
    out.forEach((it) => {
      const b = chip(it.text, it.sub);
      b.addEventListener('click', () => {
        f.min = it.set.min;
        f.max = it.set.max;
        if (el.min) el.min.value = f.min;
        if (el.max) el.max.value = f.max;
        tap('light');
        render();
      });
      host.appendChild(b);
    });
  };

  const showDone = (title, text) => {
    if (el['done-title']) el['done-title'].textContent = title;
    if (el['done-text']) el['done-text'].textContent = text;
    if (el.done) el.done.hidden = false;
  };

  const save = () => {
    try {
      globalThis.localStorage.setItem(STORE, JSON.stringify(f));
    } catch (e) {}
  };
  const drop = () => {
    try {
      globalThis.localStorage.removeItem(STORE);
    } catch (e) {}
  };

  const render = () => {
    const p = preview(f);
    if (el['preview-line']) el['preview-line'].textContent = p.text;
    if (el['preview-url']) el['preview-url'].textContent = p.url;
    const bad = errors(f);
    if (el['e-q']) el['e-q'].textContent = touched.q ? bad.q || '' : '';
    if (el['e-url']) el['e-url'].textContent = touched.url ? bad.url || '' : '';
    if (el['e-mine']) el['e-mine'].textContent = touched.mine ? bad.mine || '' : '';
    if (el['e-min']) el['e-min'].textContent = bad.min || bad.max || '';
    if (el['e-every']) el['e-every'].textContent = bad.every || '';
    if (el.send) {
      el.send.disabled = !payload(f);
      el.send.textContent = f.id ? 'Зберегти зміни' : 'Створити точку';
    }
    if (el.reset) el.reset.hidden = !f.id;
    frameChips();
    save();
  };

  const mode = (m) => {
    f.mode = m;
    const link = m === 'link';
    if (el['pane-search']) el['pane-search'].hidden = link;
    if (el['pane-link']) el['pane-link'].hidden = !link;
    // Картку рамки знімаємо повністю: для посилання фільтр несе сама адреса, і поле,
    // значення з якого нікуди не їде, гірше за відсутнє поле.
    if (el['card-frame']) el['card-frame'].hidden = link;
    const tabs = el.modes ? el.modes.querySelectorAll('button') : [];
    Array.prototype.forEach.call(tabs, (b) => b.setAttribute('aria-selected', b.dataset.mode === m ? 'true' : 'false'));
    render();
  };

  const bind = (input, key) => {
    if (!input) return;
    input.value = f[key];
    input.addEventListener('input', () => {
      f[key] = input.value;
      render();
    });
    input.addEventListener('blur', () => {
      touched[key] = true;
      render();
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && key !== 'q') {
        ev.preventDefault();
        submit();
      }
    });
  };

  function submit() {
    const p = payload(f);
    if (!p) {
      ['q', 'url', 'mine', 'min', 'max'].forEach((k) => {
        touched[k] = true;
      });
      render();
      buzz('error');
      return;
    }
    if (tg && tg.sendData) {
      buzz('success');
      tg.sendData(JSON.stringify(p));
      drop();
      showDone(f.id ? 'Зміни надіслали' : 'Точку надіслали', 'Можеш закрити вікно — бот створить точку в чаті за секунду й одразу зніме першу ціну.');
      setTimeout(() => {
        try {
          tg.close();
        } catch (e) {}
      }, 1500);
      return;
    }
    const text = asChatText(p);
    const copy = (done) => {
      if (tg && tg.copyText) return tg.copyText(text, done);
      try {
        navigator.clipboard.writeText(text).then(() => done(null), () => done(new Error('clipboard')));
      } catch (e) {
        done(new Error('clipboard'));
      }
    };
    copy(() => showDone('Вікно відкрито поза Telegram', 'Скопіюй і надішли цей рядок ботові в чат:\n\n' + text));
    buzz('warning');
  }

  // Чернетка збережена, але кнопка «переробити» несе актуальні поля точки: адрес головніший.
  const incoming = () => {
    const params = parseParams(globalThis.location ? globalThis.location.search : '', tg && tg.initDataUnsafe ? tg.initDataUnsafe.start_param : '');
    let draft = null;
    try {
      const saved = JSON.parse(globalThis.localStorage.getItem(STORE) || 'null');
      if (saved && Number(saved.v) === VERSION) draft = saved;
    } catch (e) {}
    const keep = draft && params.id && draft.id === params.id ? draft : {};
    f = Object.assign(blank(), keep, params, { state: params.state === true || (keep.state === true && params.state === undefined) });
    if (!FRESH[f.fresh]) f.fresh = 'd3';
    if (!EVERY[f.every]) f.every = 'normal';
    return params;
  };

  const paintTheme = () => {
    const light = tg && String(tg.colorScheme || '').toLowerCase() === 'light';
    doc.documentElement.dataset.theme = light ? 'light' : 'dark';
    // Кольори шапки знає лише Web App 6.1+; на старішому клієнті Telegram не робить нічого,
    // а просто пише попередження в консоль — тож навіщо їх просити.
    if (!tg || (tg.isVersionAtLeast && !tg.isVersionAtLeast('6.1'))) return;
    const ink = light ? '#f4f6f8' : '#0d1620';
    try {
      if (tg.setHeaderColor) tg.setHeaderColor(ink);
      if (tg.setBackgroundColor) tg.setBackgroundColor(ink);
    } catch (e) {}
  };

  const boot = () => {
    const params = incoming();
    paintTheme();
    if (tg) {
      try {
        tg.ready();
        tg.expand();
      } catch (e) {}
      if (tg.onEvent) tg.onEvent('themeChanged', paintTheme);
      if (tg.BackButton) {
        try {
          tg.BackButton.show();
          tg.BackButton.onClick(() => {
            try {
              tg.close();
            } catch (e) {}
          });
        } catch (e) {}
      }
    }
    if (el.warn) el.warn.hidden = !!(tg && tg.sendData);
    if (el.title) el.title.textContent = params.id ? `Точка ${params.id}` : 'Нова точка';

    if (el.modes) {
      Array.prototype.forEach.call(el.modes.querySelectorAll('button'), (b) => {
        b.addEventListener('click', () => {
          mode(b.dataset.mode);
          tap('light');
        });
      });
    }
    bind(el.q, 'q');
    bind(el.url, 'url');
    bind(el.label, 'label');
    bind(el.mine, 'mine');
    bind(el.min, 'min');
    bind(el.max, 'max');
    if (el.state) {
      el.state.checked = f.state === true;
      el.state.addEventListener('change', () => {
        f.state = !!el.state.checked;
        tap('light');
        render();
      });
    }
    mount(el['q-chips'], SUGGEST.map((s) => ({ text: s, value: s })), () => f.q, (v) => {
      f.q = v;
      if (el.q) el.q.value = v;
      touched.q = true;
    });
    mount(el['fresh-chips'], FRESH_ORDER.map((k) => ({ text: FRESH_LABEL[k], value: k })), () => f.fresh, (v) => {
      f.fresh = v;
    });
    mount(el['every-chips'], EVERY_ORDER.map((k) => ({ text: EVERY_LABEL[k], value: k })), () => f.every, (v) => {
      f.every = v;
    });
    if (el.send) el.send.addEventListener('click', submit);
    if (el.reset) {
      el.reset.addEventListener('click', () => {
        const id = f.id;
        f = Object.assign(blank(), { id, mode: f.mode, q: f.q, url: f.url, label: f.label });
        ['q', 'url', 'label', 'mine', 'min', 'max'].forEach((k) => {
          if (el[k]) el[k].value = f[k];
        });
        if (el.state) el.state.checked = false;
        mode(f.mode);
        tap('heavy');
      });
    }
    mode(f.mode);
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
