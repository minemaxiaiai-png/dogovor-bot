import { config } from './config.js';
import { getSetting } from './store.js';

export const priceDoc = () => Number(getSetting('price_doc', config.priceDoc)) || config.priceDoc;
export const pricePro = () => Number(getSetting('price_pro', config.pricePro)) || config.pricePro;
export const priceBiz = () => Number(getSetting('price_biz', config.priceBiz)) || config.priceBiz;
export const freeDocs = () => {
  const v = Number(getSetting('free_docs', config.freeDocs));
  return Number.isFinite(v) && v >= 0 ? v : config.freeDocs;
};
