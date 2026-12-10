import { config } from './config.js';
import { createBot } from './bot.js';

if (!config.botToken) {
  console.error('Не задан BOT_TOKEN. Создайте файл .env по образцу .env.example');
  process.exit(1);
}

const bot = createBot(config.botToken);
process.on('SIGINT', () => {
  bot.stop();
  process.exit(0);
});
await bot.start();
