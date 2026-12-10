import { config } from './config.js';

export class Telegram {
  constructor(token) {
    this.token = token;
    this.base = `${config.tgApiBase}/bot${token}`;
  }

  async call(method, payload = {}, timeoutMs = 30000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.base}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      const data = await res.json();
      if (!data.ok) {
        const err = new Error(`Telegram ${method}: ${data.error_code} ${data.description}`);
        err.code = data.error_code;
        err.description = data.description;
        throw err;
      }
      return data.result;
    } finally {
      clearTimeout(timer);
    }
  }

  getUpdates(offset, timeout = 25) {
    return this.call(
      'getUpdates',
      { offset, timeout, allowed_updates: ['message', 'callback_query', 'pre_checkout_query', 'inline_query'] },
      (timeout + 15) * 1000,
    );
  }

  getMe() {
    return this.call('getMe');
  }

  setMyCommands(commands) {
    return this.call('setMyCommands', { commands });
  }

  sendMessage(chatId, text, extra = {}) {
    return this.call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  }

  editMessageText(chatId, messageId, text, extra = {}) {
    return this.call('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...extra,
    });
  }

  deleteMessage(chatId, messageId) {
    return this.call('deleteMessage', { chat_id: chatId, message_id: messageId });
  }

  answerCallbackQuery(id, extra = {}) {
    return this.call('answerCallbackQuery', { callback_query_id: id, ...extra });
  }

  sendInvoice(payload) {
    return this.call('sendInvoice', payload);
  }

  answerPreCheckoutQuery(id, ok, errorMessage) {
    const payload = { pre_checkout_query_id: id, ok };
    if (!ok && errorMessage) payload.error_message = errorMessage;
    return this.call('answerPreCheckoutQuery', payload);
  }

  refundStarPayment(chargeId) {
    return this.call('refundStarPayment', { telegram_payment_charge_id: chargeId });
  }

  async sendDocument(chatId, buffer, filename, mime, extra = {}) {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('document', new Blob([buffer], { type: mime }), filename);
    for (const [k, v] of Object.entries(extra)) {
      form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
    const res = await fetch(`${this.base}/sendDocument`, { method: 'POST', body: form });
    const data = await res.json();
    if (!data.ok) {
      const err = new Error(`Telegram sendDocument: ${data.error_code} ${data.description}`);
      err.code = data.error_code;
      throw err;
    }
    return data.result;
  }
}
