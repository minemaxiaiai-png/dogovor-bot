import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { config } from './config.js';

const FONT = 'Times New Roman';
const SIZE = 24;
const CONTENT_TWIPS = 11906 - 1701 - 850;
const NONE = { style: BorderStyle.NONE, size: 0, color: 'auto' };
const THIN = { style: BorderStyle.SINGLE, size: 6, color: '000000' };
const noBorders = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };
const noCellBorders = { top: NONE, bottom: NONE, left: NONE, right: NONE };
const gridBorders = { top: THIN, bottom: THIN, left: THIN, right: THIN, insideHorizontal: THIN, insideVertical: THIN };

const run = (text, bold = false, size = SIZE) => new TextRun({ text: String(text), font: FONT, size, bold });

function paragraph(text, { center = false, bold = false, noIndent = false, align, right = false } = {}) {
  const alignment = right ? AlignmentType.RIGHT : center ? AlignmentType.CENTER : align === 'left' ? AlignmentType.LEFT : AlignmentType.JUSTIFIED;
  return new Paragraph({
    alignment,
    indent: center || right || noIndent ? undefined : { firstLine: 709 },
    spacing: { after: 100, line: 276 },
    children: [run(text, bold)],
  });
}

function heading(text) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 220, after: 220 },
    children: [run(text.toUpperCase(), true, 26)],
  });
}

function cell(paragraphs, widthPct, borders = noCellBorders) {
  return new TableCell({ width: { size: widthPct, type: WidthType.PERCENTAGE }, borders, children: paragraphs });
}

function blockToDocx(b) {
  switch (b.t) {
    case 'h':
      return [heading(b.text)];
    case 'p':
      return [paragraph(b.text, { center: b.center, bold: b.bold, right: b.right })];
    case 'ul':
      return b.items.map((item) => new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        indent: { left: 709, hanging: 354 },
        spacing: { after: 60, line: 276 },
        children: [run(`— ${item}`)],
      }));
    case 'row':
      return [
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: noBorders,
          rows: [
            new TableRow({
              children: [
                cell([paragraph(b.left, { align: 'left', noIndent: true })], 50),
                cell([new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { after: 100 }, children: [run(b.right)] })], 50),
              ],
            }),
          ],
        }),
        new Paragraph({ children: [] }),
      ];
    case 'table': {
      const cols = b.rows[0].length;
      const table = new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: gridBorders,
        layout: TableLayoutType.FIXED,
        columnWidths: b.widths ? b.widths.map((f) => Math.round(f * CONTENT_TWIPS)) : Array(cols).fill(Math.round(CONTENT_TWIPS / cols)),
        rows: b.rows.map(
          (r) => new TableRow({
            children: r.map((c) => new TableCell({ children: [new Paragraph({ spacing: { after: 0, line: 276 }, children: [run(c)] })] })),
          }),
        ),
      });
      return [table, new Paragraph({ children: [] })];
    }
    case 'sign': {
      const pct = Math.floor(100 / b.parties.length);
      return [
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: noBorders,
          rows: [
            new TableRow({
              children: b.parties.map((p) =>
                cell(
                  [
                    new Paragraph({ spacing: { after: 300 }, children: [run(p.role, true)] }),
                    new Paragraph({ spacing: { after: 0 }, children: [run('____________________')] }),
                    new Paragraph({ spacing: { after: 0 }, children: [run(`/ ${p.name} /`)] }),
                  ],
                  pct,
                ),
              ),
            }),
          ],
        }),
        new Paragraph({ children: [] }),
      ];
    }
    case 'pb':
      return [new Paragraph({ children: [new PageBreak()] })];
    default:
      return [];
  }
}

export function renderDocx(blocks, { title, promo } = {}) {
  const children = blocks.flatMap(blockToDocx);
  if (promo) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 200 },
        children: [new TextRun({ text: promo, font: FONT, size: 16, color: '888888' })],
      }),
    );
  }
  const doc = new Document({
    title: title || 'Документ',
    creator: config.brand,
    sections: [
      {
        properties: { page: { margin: { top: 1134, bottom: 1134, left: 1701, right: 850 } } },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ children: ['Страница ', PageNumber.CURRENT, ' из ', PageNumber.TOTAL_PAGES], font: FONT, size: 18, color: '555555' }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
