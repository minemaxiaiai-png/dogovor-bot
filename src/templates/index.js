import realty from './realty.js';
import money from './money.js';
import business from './business.js';
import protect from './protect.js';
import extra from './extra.js';
import pro from './pro.js';
import { templatesUa } from './ua/index.js';

export const templates = [...realty, ...money, ...business, ...protect, ...extra, ...pro].map((t) => ({ lang: 'ru', ...t }));
export { templatesUa };

export const allTemplates = [...templates, ...templatesUa];

export function getTemplate(id) {
  return allTemplates.find((t) => t.id === id) || null;
}

export function templatesFor(lang) {
  return lang === 'ua' ? templatesUa : templates;
}

export const categories = [...new Set(templates.map((t) => t.category))];
export const categoriesUa = [...new Set(templatesUa.map((t) => t.category))];
