// Where outgoing messages go. With no OUTBOUND_WEBHOOK_URL nothing leaves the app: messages only appear in the inbox.
// With one, each message is posted there, signed, for Twilio, WhatsApp, n8n or your own code to pass on.
import { sign } from './security.js';

export function webhookDelivery({ url, secret, tries = 3, wait = 500 }) {
  return async (lead, message) => {
    const body = JSON.stringify({ id: message.id, to: lead.contact, name: lead.name, channel: lead.channel, text: message.text });
    let problem;
    for (let i = 0; i < tries; i++) {
      if (i) await new Promise(r => setTimeout(r, wait * 2 ** i));
      try {
        const at = Date.now();
        const r = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), body,
          headers: { 'content-type': 'application/json', 'idempotency-key': message.id, 'x-foyer-timestamp': String(at), 'x-foyer-signature': sign(secret, at, body) } });
        if (r.ok) return;
        problem = new Error(`Delivery failed with ${r.status}`);
        if (r.status < 500 && r.status !== 429) break;
      } catch (e) { problem = e; }
    }
    throw problem;
  };
}
