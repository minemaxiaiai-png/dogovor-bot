import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

export const config = {
  root: ROOT,
  botToken: process.env.BOT_TOKEN || '',
  adminIds: (process.env.ADMIN_IDS || '').split(',').map((s) => Number(s.trim())).filter(Boolean),
  dbPath: process.env.DB_PATH || path.join(ROOT, 'data', 'bot.sqlite'),
  tgApiBase: process.env.TG_API_BASE || 'https://api.telegram.org',
  brand: process.env.BRAND || 'ДоговірБот',
  botUsername: process.env.BOT_USERNAME || '',
  support: process.env.SUPPORT || '',
  siteUrl: process.env.SITE_URL || '',
  priceDoc: Number(process.env.PRICE_DOC || 120),
  pricePro: Number(process.env.PRICE_PRO || 390),
  priceBiz: Number(process.env.PRICE_BIZ || 299),
  freeDocs: Number(process.env.FREE_DOCS || 1),
  proDays: 30,
  bizDays: Number(process.env.BIZ_DAYS || 30),
  devFree: process.env.DEV_FREE === '1',
  googleVerificationFile: process.env.GOOGLE_VERIFICATION_FILE || '',
  googleVerification: process.env.GOOGLE_VERIFICATION || '',
  telegraphToken: process.env.TELEGRAPH_TOKEN || '',
  indexnowKey: process.env.INDEXNOW_KEY || '',
  promoFooter: process.env.PROMO_FOOTER !== '0' && !!process.env.BOT_USERNAME,
};
