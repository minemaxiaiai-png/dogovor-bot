import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const [, , page, out, width = '390', height = '1400'] = process.argv;
const port = 9300 + Math.floor(Math.random() * 500);
const profile = path.join(process.cwd(), 'test', 'out', 'chrome-cdp');
const proc = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });

try {
  let list = [];
  for (let i = 0; i < 20 && !list.length; i++) {
    await new Promise((r) => setTimeout(r, 300));
    try {
      list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    } catch {
      list = [];
    }
  }
  const target = list.find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m.result);
      pending.delete(m.id);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const i = ++id;
      pending.set(i, resolve);
      ws.send(JSON.stringify({ id: i, method, params }));
    });

  await send('Emulation.setDeviceMetricsOverride', { width: Number(width), height: Number(height), deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: pathToFileURL(page).href });
  await new Promise((r) => setTimeout(r, 1500));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  const metrics = await send('Runtime.evaluate', {
    expression: 'JSON.stringify({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth })',
    returnByValue: true,
  });
  console.log(metrics.result.value);
  ws.close();
} finally {
  proc.kill();
}
