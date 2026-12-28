import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
export const newToken = () => randomBytes(24).toString('base64url');

// Webhooks are signed over "<timestamp>.<body>", so a captured request cannot be changed or replayed later.
export const sign = (secret, timestamp, body) => createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
export function verify(secret, timestamp, body, signature, now = Date.now()) {
  return !!secret && Math.abs(now - Number(timestamp)) < 5 * 6e4 && same(sign(secret, timestamp, body), signature ?? '');
}

export class Sessions {
  constructor(password) {
    this.salt = randomBytes(16);
    this.hash = password ? scryptSync(password, this.salt, 32) : null;
    this.open = new Map();
  }
  login(password) {
    if (!this.hash || !timingSafeEqual(this.hash, scryptSync(String(password ?? ''), this.salt, 32))) return null;
    const token = newToken(); this.open.set(token, Date.now() + 7 * 864e5); return token;
  }
  valid(token) { const until = this.open.get(token); if (until && until > Date.now()) return true; this.open.delete(token); return false; }
  logout(token) { this.open.delete(token); }
}

// At most `max` calls per key in a sliding window.
export class RateLimit {
  constructor(max, windowMs) { Object.assign(this, { max, windowMs, hits: new Map() }); }
  allow(key, now = Date.now()) {
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.at(-1) < now - this.windowMs) this.hits.delete(k);
    const recent = (this.hits.get(key) ?? []).filter(t => t > now - this.windowMs);
    if (recent.length >= this.max) return false;
    recent.push(now); this.hits.set(key, recent); return true;
  }
}
