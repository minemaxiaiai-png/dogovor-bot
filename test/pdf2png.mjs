import fs from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const [, , input, outPrefix, pagesArg] = process.argv;
const data = new Uint8Array(fs.readFileSync(input));
const doc = await pdfjs.getDocument({ data, verbosity: 0, disableFontFace: true }).promise;

class Factory {
  create(w, h) {
    const canvas = createCanvas(Math.ceil(w), Math.ceil(h));
    return { canvas, context: canvas.getContext('2d') };
  }

  reset(cc, w, h) {
    cc.canvas.width = Math.ceil(w);
    cc.canvas.height = Math.ceil(h);
  }

  destroy(cc) {
    cc.canvas.width = 0;
    cc.canvas.height = 0;
  }
}

const factory = new Factory();
const pages = pagesArg ? pagesArg.split(',').map(Number) : [1];
for (const n of pages) {
  const page = await doc.getPage(n);
  const viewport = page.getViewport({ scale: 1.6 });
  const cc = factory.create(viewport.width, viewport.height);
  await page.render({ canvasContext: cc.context, viewport, canvasFactory: factory }).promise;
  const file = `${outPrefix}-p${n}.png`;
  fs.writeFileSync(file, cc.canvas.toBuffer('image/png'));
  console.log(file);
}
