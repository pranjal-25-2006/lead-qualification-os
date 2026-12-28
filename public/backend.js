// Two ways to run the same app. Both offer: snapshot(), call(command, args), onChange.
import { Workspace } from './core/workspace.js';
import { seedState } from './core/seed.js';
import { scriptedAgent } from './core/scripted.js';
import { instructions, transcript } from './core/claude.js';
import { toolList } from './core/tools.js';
import { zoneShift } from './zone.js';

// The real product: state lives in the server's database.
export class ServerBackend {
  async start(onChange) {
    this.onChange = onChange;
    await this.refresh();
    const events = new EventSource('api/events');
    const look = () => this.refresh().catch(() => {});
    events.onmessage = look;
    // A server without live updates refuses the stream for good. Then this checks for news itself, while someone is watching.
    events.onerror = () => {
      if (events.readyState !== EventSource.CLOSED || this.poll) return;
      const seen = () => { if (!document.hidden) look(); };
      this.poll = setInterval(seen, 20_000); document.addEventListener('visibilitychange', seen);
    };
  }
  async ask(path, body) {
    const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error ?? 'The server did not answer.'), { status: r.status });
    return data;
  }
  take(data) {
    this.shift = zoneShift(data.zone);
    if (this.shift) data = { ...data, state: this.shift.state(data.state), now: this.shift.shown(data.now) };
    this.data = data; this.skew = data.now - Date.now(); this.onChange();
  }
  async refresh() { this.take(await this.ask('api/state')); }
  async login(password) { await this.ask('api/login', { password }); }
  async logout() { await this.ask('api/logout', {}); location.reload(); }
  async call(name, args) {
    if (this.shift && typeof args.start === 'number') args = { ...args, start: this.shift.real(args.start) };
    const d = await this.ask('api/commands/' + name, args); this.take(d); return d.result;
  }
  reset() { return this.call('resetDemo', {}); }
  snapshot() { return { ...this.data, now: Date.now() + this.skew, busy: new Set(this.data.busy), server: true }; }
}

// The demo: the same engine inside the page, saved only in this browser.
const KEY = 'foyer-demo-2';
export class BrowserBackend {
  async start(onChange) {
    let state = null;
    try { state = JSON.parse(localStorage.getItem(KEY)); } catch {}
    this.agentName = 'scripted';
    this.ws = new Workspace({
      state: state?.v === 1 ? state : await seedState(),
      agent: job => this.agentName === 'claude' ? this.claude(job) : new Promise(r => setTimeout(r, 700)).then(() => scriptedAgent(job)),
      onChange: () => { try { localStorage.setItem(KEY, JSON.stringify(this.ws.state)); } catch {} onChange(); },
    });
    onChange();
    this.ws.resume();
    setInterval(() => this.ws.tick(), 15_000);
    this.sample = await window.claude?.use?.('sample').catch(() => null);
    if (this.sample) onChange();
  }
  async claude({ ws, lead, run }) {
    const tools = toolList.map(t => ({ ...t, execute: input => run(t.name, input) }));
    const input = [{ role: 'user', content: instructions(ws, lead) + '\n\nThe conversation follows.' }, { role: 'assistant', content: 'Understood.' }, ...transcript(lead)];
    return (await this.sample(input, { tools })).text;
  }
  setAgent(name) { this.agentName = name; }
  async call(name, args) { return this.ws[name](args); }
  async reset() { this.ws.state = await seedState(); this.ws.onChange(); }
  snapshot() { const { ws } = this; return { state: ws.state, busy: ws.busy, now: ws.now(), agent: this.agentName, demo: true, canUseClaude: !!this.sample, server: false }; }
}
