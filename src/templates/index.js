import realty from './realty.js';
import money from './money.js';
import business from './business.js';
import protect from './protect.js';

export const templates = [...realty, ...money, ...business, ...protect];

export function getTemplate(id) {
  return templates.find((t) => t.id === id) || null;
}

export const categories = [...new Set(templates.map((t) => t.category))];
