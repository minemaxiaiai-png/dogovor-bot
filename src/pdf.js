import path from 'node:path';
import PDFDocument from 'pdfkit';
import { config } from './config.js';

const FONT_DIR = path.join(config.root, 'assets', 'fonts');
const FONT = 'serif';
const FONT_BOLD = 'serif-bold';
const SIZE = 12;
const INDENT = 35;

function ensureSpace(doc, h) {
  if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
}

function drawBlock(doc, b, width) {
  const left = doc.page.margins.left;
  switch (b.t) {
    case 'h':
      ensureSpace(doc, 60);
      doc.moveDown(0.4);
      doc.font(FONT_BOLD).fontSize(13).text(b.text.toUpperCase(), { align: 'center', lineGap: 3 });
      doc.moveDown(0.6);
      doc.font(FONT).fontSize(SIZE);
      break;
    case 'p': {
      const opts = { lineGap: 3, align: b.right ? 'right' : b.center ? 'center' : 'both' };
      if (!b.center && !b.right) opts.indent = INDENT;
      doc.font(b.bold ? FONT_BOLD : FONT).text(b.text, opts);
      doc.font(FONT);
      doc.moveDown(0.25);
      break;
    }
    case 'ul':
      for (const item of b.items) {
        doc.text(`— ${item}`, { lineGap: 3, align: 'both', indentAllLines: 20 });
        doc.moveDown(0.15);
      }
      doc.moveDown(0.2);
      break;
    case 'row': {
      ensureSpace(doc, 50);
      const y = doc.y;
      const half = width / 2;
      doc.font(FONT).text(b.left, left, y, { width: half, lineGap: 3 });
      const leftBottom = doc.y;
      doc.text(b.right, left + half, y, { width: half, align: 'right', lineGap: 3 });
      doc.x = left;
      doc.y = Math.max(leftBottom, doc.y);
      doc.moveDown(0.4);
      break;
    }
    case 'table': {
      const cols = b.rows[0].length;
      const widths = b.widths ? b.widths.map((f) => f * width) : Array(cols).fill(width / cols);
      for (const row of b.rows) {
        const heights = row.map((cell, i) => doc.heightOfString(String(cell), { width: widths[i] - 10, lineGap: 2 }));
        const h = Math.max(...heights) + 10;
        ensureSpace(doc, h + 5);
        const y = doc.y;
        let x = left;
        row.forEach((cell, i) => {
          doc.rect(x, y, widths[i], h).lineWidth(0.5).stroke();
          doc.font(FONT).text(String(cell), x + 5, y + 5, { width: widths[i] - 10, lineGap: 2 });
          x += widths[i];
        });
        doc.x = left;
        doc.y = y + h;
      }
      doc.moveDown(0.4);
      break;
    }
    case 'sign': {
      ensureSpace(doc, 80);
      const y = doc.y;
      const colW = width / b.parties.length - 15;
      let bottom = y;
      b.parties.forEach((p, i) => {
        const cx = left + i * (width / b.parties.length);
        doc.font(FONT_BOLD).text(p.role, cx, y, { width: colW, lineGap: 3 });
        let yy = doc.y + 14;
        doc.font(FONT).text('____________________', cx, yy, { width: colW, lineBreak: false });
        yy = doc.y + 2;
        doc.text(`/ ${p.name} /`, cx, yy, { width: colW, lineGap: 3 });
        bottom = Math.max(bottom, doc.y);
      });
      doc.x = left;
      doc.y = bottom;
      doc.moveDown(0.8);
      break;
    }
    case 'pb':
      doc.addPage();
      break;
    default:
      break;
  }
}

function addPageNumbers(doc, promo) {
  const range = doc.bufferedPageRange();
  const last = range.start + range.count - 1;
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor('#555555')
      .text(`Страница ${i + 1} из ${range.count}`, doc.page.margins.left, doc.page.height - 40, { width, align: 'center', lineBreak: false });
    if (promo && i === last) {
      doc.fontSize(8).fillColor('#888888').text(promo, doc.page.margins.left, doc.page.height - 52, { width, align: 'left', lineBreak: false });
    }
    doc.page.margins.bottom = bottom;
  }
}

export function renderPdf(blocks, { title, promo } = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 57, bottom: 57, left: 85, right: 43 },
      bufferPages: true,
      info: { Title: title || 'Документ', Creator: config.brand },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont(FONT, path.join(FONT_DIR, 'PT_Serif-Web-Regular.ttf'));
    doc.registerFont(FONT_BOLD, path.join(FONT_DIR, 'PT_Serif-Web-Bold.ttf'));
    doc.font(FONT).fontSize(SIZE).lineGap(3);

    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    for (const b of blocks) drawBlock(doc, b, width);
    addPageNumbers(doc, promo);
    doc.end();
  });
}
