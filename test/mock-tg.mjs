import http from 'node:http';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT_METHODS = new Set(['sendMessage', 'editMessageText', 'sendInvoice', 'sendDocument', 'answerPreCheckoutQuery']);

export async function startMock(port = 0) {
  const state = {
    calls: [],
    updates: [],
    messages: [],
    invoices: [],
    documents: [],
    preCheckout: [],
    nextMessageId: 100,
    nextUpdateId: 1,
    outCount: 0,
  };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const method = req.url.split('/').pop().split('?')[0];
    const ct = req.headers['content-type'] || '';
    let payload = {};
    if (ct.includes('application/json')) {
      try {
        payload = JSON.parse(body.toString('utf8'));
      } catch {
        payload = {};
      }
    }
    state.calls.push({ method, payload, body });
    if (OUT_METHODS.has(method)) state.outCount++;
    const reply = (result) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result }));
    };

    switch (method) {
      case 'getMe':
        return reply({ id: 1, is_bot: true, first_name: 'ДоговорБот', username: 'dogovor_test_bot' });
      case 'getUpdates':
        if (state.updates.length === 0) {
          await sleep(120);
          return reply([]);
        }
        return reply(state.updates.splice(0, 10));
      case 'sendMessage': {
        const m = {
          message_id: state.nextMessageId++,
          chat: { id: payload.chat_id },
          date: Math.floor(Date.now() / 1000),
          text: payload.text,
          reply_markup: payload.reply_markup,
        };
        state.messages.push(m);
        return reply(m);
      }
      case 'editMessageText': {
        const m = {
          message_id: payload.message_id,
          chat: { id: payload.chat_id },
          date: Math.floor(Date.now() / 1000),
          text: payload.text,
          reply_markup: payload.reply_markup,
          edited: true,
        };
        state.messages.push(m);
        return reply(m);
      }
      case 'sendInvoice': {
        const invoice = {
          title: payload.title,
          description: payload.description,
          payload: payload.payload,
          currency: payload.currency,
          prices: payload.prices,
        };
        state.invoices.push(invoice);
        const m = { message_id: state.nextMessageId++, chat: { id: payload.chat_id }, invoice };
        state.messages.push(m);
        return reply(m);
      }
      case 'sendDocument':
        state.documents.push({ chat_id: payload.chat_id, body, caption: payload.caption });
        return reply({ message_id: state.nextMessageId++ });
      case 'answerPreCheckoutQuery':
        state.preCheckout.push(payload);
        return reply(true);
      default:
        return reply(true);
    }
  });

  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    state,
    port: server.address().port,
    close: () => new Promise((r) => server.close(r)),
    pushUpdate(u) {
      state.updates.push({ update_id: state.nextUpdateId++, ...u });
    },
  };
}
