import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { allTemplates as templates } from '../src/templates/index.js';
import { blankValues, finalize } from '../src/tpl.js';
import { renderPdf } from '../src/pdf.js';
import { renderDocx } from '../src/docx.js';
import { toPlainText } from '../src/doc-model.js';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out', 'all');
fs.mkdirSync(OUT, { recursive: true });
const BAD = ['__BLANK__', 'undefined', 'NaN', 'null', '[object Object]'];
let failures = 0;

function sample(f, variant = 0) {
  switch (f.type) {
    case 'date':
      return '15.03.2026';
    case 'money':
      return '123456.78';
    case 'number':
      return '12';
    case 'inn':
      return '7707083893';
    case 'code':
      return '12345678';
    case 'choice':
      return f.options[variant % f.options.length].value;
    default:
      return /pass/.test(f.key) ? 'серия 45 12, № 345678, выдан ОВД Пресненского р-на г. Москвы 12.03.2015, код 770-001' : 'Тестовое значение';
  }
}

function sampleAnswers(doc, variant, skipOptional = false) {
  const v = {};
  for (const f of doc.fields) {
    if (f.when && !f.when(v)) continue;
    if (skipOptional && f.required === false) continue;
    v[f.key] = sample(f, variant);
  }
  return v;
}

function docxText(buf) {
  const files = unzipSync(new Uint8Array(buf));
  return strFromU8(files['word/document.xml']).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

async function pdfInfo(buf) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.map((it) => it.str).join(' '));
  }
  return { pages: doc.numPages, text: pages.join('\n').replace(/\s+/g, ' ') };
}

function check(text, name) {
  for (const bad of BAD) {
    if (text.includes(bad)) {
      failures++;
      console.error(`  ✗ ${name}: найден «${bad}»`);
    }
  }
}

function validateFields(doc) {
  const keys = new Set();
  for (const f of doc.fields) {
    if (!f.key || !f.label || !f.type) throw new Error(`${doc.id}: поле без key/label/type`);
    if (keys.has(f.key)) throw new Error(`${doc.id}: дубликат ключа ${f.key}`);
    keys.add(f.key);
    if (typeof f.label === 'string' && f.label.length > 90) throw new Error(`${doc.id}: слишком длинный label у ${f.key}`);
    if (f.type === 'choice') {
      if (!f.options?.length) throw new Error(`${doc.id}: choice без вариантов (${f.key})`);
      for (const o of f.options) {
        const data = `a:${f.key}:${o.value}`;
        if (Buffer.byteLength(data) > 64) throw new Error(`${doc.id}: callback_data длиннее 64 байт (${data})`);
        if (o.value.includes(':')) throw new Error(`${doc.id}: двоеточие в значении ${o.value}`);
      }
    }
    if (Buffer.byteLength(`d:${doc.id}`) > 64) throw new Error(`${doc.id}: слишком длинный id`);
  }
  for (const p of ['id', 'short', 'title', 'category', 'seoTitle', 'description', 'build']) {
    if (!doc[p]) throw new Error(`${doc.id}: нет поля ${p}`);
  }
  if (doc.short.length > 24) throw new Error(`${doc.id}: short длиннее 24 символов (${doc.short})`);
}

const ids = new Set();
for (const doc of templates) {
  try {
    if (ids.has(doc.id)) throw new Error(`дубликат id ${doc.id}`);
    ids.add(doc.id);
    validateFields(doc);

    const blank = finalize(doc.build(blankValues(doc)));
    const blankText = toPlainText(blank);
    check(blankText, `${doc.id} (бланк)`);
    if (!blankText.includes('____')) throw new Error('в бланке нет подчёркиваний-заглушек');
    if (doc.build(blankValues(doc)).length !== blank.length) throw new Error('finalize изменил число блоков');

    let pages = 0;
    let chars = 0;
    for (const [variant, skipOptional] of [[0, false], [1, false], [2, false], [0, true]]) {
      const v = sampleAnswers(doc, variant, skipOptional);
      const blocks = finalize(doc.build(v));
      const plain = toPlainText(blocks);
      check(plain, `${doc.id} (вариант ${variant}${skipOptional ? ', без необязательных' : ''})`);
      const docxBuf = await renderDocx(blocks, { title: doc.title });
      check(docxText(docxBuf), `${doc.id} DOCX`);
      const pdfBuf = await renderPdf(blocks, { title: doc.title });
      if (variant === 0 && !skipOptional) {
        const info = await pdfInfo(pdfBuf);
        check(info.text, `${doc.id} PDF`);
        pages = info.pages;
        chars = plain.length;
        fs.writeFileSync(path.join(OUT, `${doc.id}.pdf`), pdfBuf);
        fs.writeFileSync(path.join(OUT, `${doc.id}.docx`), docxBuf);
      }
    }
    const visible = doc.fields.filter((f) => !f.when || f.when(sampleAnswers(doc, 0))).length;
    console.log(`✓ ${doc.id.padEnd(24)} вопросов: ${String(visible).padStart(2)}, страниц: ${pages}, знаков: ${chars}`);
  } catch (e) {
    failures++;
    console.error(`✗ ${doc.id}: ${e.message}`);
  }
}

console.log(`\nШаблонов: ${templates.length}, ошибок: ${failures}`);
process.exit(failures ? 1 : 0);
