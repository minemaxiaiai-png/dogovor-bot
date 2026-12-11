import { Telegram } from './tg.js';
import { init, onUpdate, setup } from './flow.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createBot(token) {
  const tg = new Telegram(token);
  init(tg);
  let offset = 0;
  let running = false;

  async function loop() {
    while (running) {
      try {
        const updates = await tg.getUpdates(offset, 25);
        for (const u of updates) {
          offset = u.update_id + 1;
          try {
            await onUpdate(u);
          } catch (e) {
            console.error(`[update ${u.update_id}]`, e);
          }
        }
      } catch (e) {
        if (!running) break;
        console.error('[poll]', e.message);
        await sleep(3000);
      }
    }
  }

  return {
    tg,
    async start() {
      for (let attempt = 1; ; attempt++) {
        try {
          await setup();
          break;
        } catch (e) {
          console.error(`[setup] попытка ${attempt}: ${e.message}`);
          if (attempt >= 10) throw e;
          await sleep(5000);
        }
      }
      running = true;
      loop();
    },
    stop() {
      running = false;
    },
  };
}
