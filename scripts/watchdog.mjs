import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = fs.openSync(path.join(root, 'bot.log'), 'a');
const err = fs.openSync(path.join(root, 'bot.err.log'), 'a');
const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

for (;;) {
  const child = spawn(process.execPath, ['src/index.js'], { cwd: root, stdio: ['ignore', out, err] });
  await new Promise((resolve) => {
    child.on('exit', (code) => {
      fs.writeSync(out, `${stamp()} бот завершился (код ${code}), перезапуск через 5 с\n`);
      resolve();
    });
  });
  await new Promise((r) => setTimeout(r, 5000));
}
