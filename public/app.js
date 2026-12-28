import { STAGES, CHANNELS } from './core/workspace.js';
import { evaluate, describe } from './core/score.js';
import { timeText } from './core/calendar.js';
import { BrowserBackend, ServerBackend } from './backend.js';
import { VIEWS, screens, use, draw, impact, byNeed, day, esc, options, stageName } from './views.js';
import { startTooltips } from './charts.js';
import { icon } from './icons.js';

const $ = id => document.getElementById(id);
const main = $('main'), dialog = $('dialog'), root = document.documentElement;
const backend = root.dataset.backend === 'server' ? new ServerBackend() : new BrowserBackend();

const ui = { lead: null, as: 'customer', q: '', box: 'all', stage: 'all', channel: 'all', sort: 'recent', board: false, limit: 40, days: 30, tables: new Set(), week: 0, open: false, info: false, hit: null, playbook: null, drafts: {}, editing: null, deleting: false };
let s; // latest snapshot
const view = () => VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'dashboard';

function toast(text) { $('toast').textContent = text; clearTimeout(toast.t); toast.t = setTimeout(() => { $('toast').textContent = ''; }, 5000); }
async function call(name, args) {
  try { return { value: await backend.call(name, args) }; }
  catch (e) { if (e.status === 401) signIn(); else toast(e.message); return null; }
}

/* ---------- Painting ---------- */
let waiting = false, dragging = null, seen = '';
const refresh = () => { if (!waiting && !dragging) { waiting = true; requestAnimationFrame(() => { waiting = false; paint(); }); } };
const drawCharts = () => { for (const e of main.querySelectorAll('[data-chart]')) e.innerHTML = draw(e.dataset.chart, Math.max(240, Math.floor(e.clientWidth))); };
const themes = { system: 'Match my device', light: 'Light', dark: 'Dark' };
const theme = () => { try { return localStorage.getItem('foyer-theme') ?? 'system'; } catch { return 'system'; } };
const applyTheme = t => { if (t !== 'system') root.dataset.theme = t; else delete root.dataset.theme; };

function paint() {
  s = backend.snapshot();
  if (!s.state) return;
  const v = view(), leads = s.state.leads;
  if (!leads.some(l => l.id === ui.lead)) ui.lead = [...leads].sort(byNeed)[0]?.id ?? null;
  const flags = leads.filter(l => l.flag).length, due = leads.filter(l => l.followUp && l.followUp.at < s.now + 864e5).length;
  root.dataset.view = v; document.title = `${VIEWS[v][0]}, Foyer`;
  $('tabs').innerHTML = Object.entries(VIEWS).map(([id, [t, ic]]) => `${id === 'agent' ? '<hr>' : ''}<button data-act="go" data-view="${id}"${id === v ? ' aria-current="page"' : ''}>${icon(ic, 19)}<span>${t}</span>${id === 'inbox' && flags ? `<b class="hot" title="Need a person">${flags}</b>` : id === 'follow-ups' && due ? `<b title="Going out in the next day">${due}</b>` : ''}</button>`).join('');
  $('status').innerHTML = `<i></i><span><strong>Agent is on</strong><span>${s.agent === 'claude' ? 'Claude' : 'Built-in agent'}, answering day and night</span></span>`;
  const focused = document.activeElement?.closest('#tools') && document.activeElement.id;
  $('tools').innerHTML = `<p class="place"><strong>${esc(s.state.playbook.business)}</strong>${s.demo ? s.open ? '<span class="pill" title="Everyone here is invented. All visitors share this demo and it starts over each day, so please do not add real names or numbers."><i></i>Public demo, resets daily</span>' : '<span class="pill" title="Everyone here is invented and the business is fictional"><i></i>Demo data</span>' : ''}</p>
    <span class="clock">${icon('clock', 16)}<span>${day(s.now)}, ${timeText(s.now)}</span></span>${s.demo ? `<button id="skip" class="ghost" data-act="skip" title="Moves the demo clock so you can see follow-ups go out">${icon('skip', 17)}<span>Skip a day</span></button>` : ''}
    ${s.canUseClaude ? `<select id="agent" aria-label="Agent">${options([['scripted', 'Built-in agent'], ['claude', 'Claude agent']], s.agent)}</select>` : ''}
    <button id="more" class="ghost sq" data-act="settings" title="Settings" aria-label="Settings">${icon('sliders', 18)}</button><button id="add" class="go" data-act="add">${icon('plus', 17)}<span>Add lead</span></button>`;
  if (focused) $(focused)?.focus({ preventScroll: true });

  // Keep what someone is typing, where they are typing it, and how far they have scrolled.
  const f = document.activeElement, keep = f && main.contains(f) && f.id ? [f.id, f.selectionStart, f.selectionEnd] : null;
  const scroll = Object.fromEntries([...main.querySelectorAll('[data-scroll]')].map(e => [e.dataset.scroll, [e.scrollTop, e.scrollLeft]])), top = main.scrollTop;
  use(s, ui);
  main.innerHTML = screens[v]();
  drawCharts();
  for (const e of main.querySelectorAll('[data-draft]')) if (e.id in ui.drafts) e.value = ui.drafts[e.id];
  for (const e of main.querySelectorAll('[data-scroll]')) [e.scrollTop, e.scrollLeft] = scroll[e.dataset.scroll] ?? [0, 0];
  main.scrollTop = top;
  if (keep && $(keep[0])) { const e = $(keep[0]); e.focus({ preventScroll: true }); try { e.setSelectionRange(keep[1], keep[2]); } catch {} }
  const log = $('log'), mark = `${ui.lead}/${log?.childElementCount}`;
  if (log && ui.hit) $('hit')?.scrollIntoView({ block: 'center' });
  else if (log && mark !== seen) { log.scrollTop = log.scrollHeight; if (seen.startsWith(ui.lead + '/')) [...log.querySelectorAll('.msg')].at(-1)?.classList.add('new'); }
  if (log) seen = mark;
}
let wide = 0;
new ResizeObserver(() => { if (main.clientWidth !== wide) { wide = main.clientWidth; if (s) requestAnimationFrame(drawCharts); } }).observe(main);

/* ---------- Dialogs ---------- */
const show = html => { dialog.innerHTML = html; dialog.showModal(); };
const closer = '<button type="button" data-act="close">Close</button>';
const addForm = () => show(`<form data-form="add"><h2>Add a lead</h2><label>Name<input id="a-name" name="name" required maxlength="80"></label><label>Phone, email or handle<input id="a-contact" name="contact" maxlength="120"></label><label>Channel<select id="a-channel" name="channel">${options(CHANNELS.map(c => [c, c]))}</select></label><label>Their first message<textarea id="a-message" name="message" rows="3" placeholder="The agent answers this straight away"></textarea></label><div class="row"><button class="go">Add lead</button>${closer}</div></form>`);
const importForm = () => show(`<form data-form="import"><h2>Import leads</h2><p>Paste rows from a spreadsheet: name, contact, channel, first message. The agent answers every row that has a message.</p><textarea id="i-rows" name="rows" rows="8" required aria-label="Rows" placeholder="Jo Park, +1 416 555 0133, SMS, We want a new kitchen"></textarea><div class="row"><button class="go">Import</button>${closer}</div></form>`);
const settings = () => show(`<form><h2>Settings</h2><label>Appearance<select id="theme">${options(Object.entries(themes), theme())}</select></label>${s.demo ? `<div class="stackup"><strong>Demo data</strong><p class="dim">Puts back the original leads, conversations and rules. Anything you added is removed.</p><button type="button" data-act="reset">${icon('reset', 17)}Reset the demo</button></div>` : ''}<div class="row">${closer}${s.login ? `<button type="button" data-act="logout">${icon('out', 17)}Sign out</button>` : ''}</div></form>`);

function parseRows(text) {
  const sep = text.includes('\t') ? '\t' : ',', rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else if (c !== undefined) cell += c; else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === sep && !(sep === ',' && row.length >= 3)) { row.push(cell.trim()); cell = ''; } // commas inside the message are kept
    else if (c === '\n' || c === undefined) { row.push(cell.trim()); if (row.some(Boolean)) rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (/^name$/i.test(rows[0]?.[0] ?? '')) rows.shift();
  return rows.filter(r => r[0]).map(([name, contact, channel, message]) => ({ name, contact, channel: CHANNELS.find(c => c.toLowerCase() === (channel ?? '').toLowerCase()) ?? 'Website', message }));
}
const csv = () => { const p = s.state.playbook, cell = v => `"${(/^[=+\-@\t\r]/.test(v) ? "'" + v : String(v ?? '')).replace(/"/g, '""')}"`; return [['Name', 'Contact', 'Channel', 'Stage', 'Score', ...p.fields.map(f => f.label)], ...s.state.leads.map(l => [l.name, l.contact, l.channel, stageName(l.stage), evaluate(p, l.facts).score, ...p.fields.map(f => l.facts[f.id] ? describe(f, l.facts[f.id]) : '')])].map(r => r.map(cell).join(',')).join('\n'); };

/* ---------- Events ---------- */
const nudges = () => backend.snapshot().state.leads.flatMap(l => l.log).filter(m => m.by === 'follow-up').length;
const copyText = async (text, done) => { try { await navigator.clipboard.writeText(text); toast(done); } catch { show(`<form><h2>Copy this</h2><textarea rows="10" readonly aria-label="Text to copy">${esc(text)}</textarea><div class="row">${closer}</div></form>`); } };
const acts = {
  go: d => { if (location.hash === '#' + d.view) main.scrollTop = 0; location.hash = d.view; },
  open: d => { Object.assign(ui, { lead: d.id, open: true, info: false, hit: null, editing: null, deleting: false }); if (view() !== 'inbox') Object.assign(ui, { q: '', box: 'all' }); location.hash = 'inbox'; refresh(); },
  back: () => { ui.open = false; refresh(); }, info: () => { ui.info = !ui.info; refresh(); },
  box: d => { ui.box = d.box; refresh(); },
  days: d => { ui.days = +d.d; refresh(); },
  table: d => { if (!ui.tables.delete(d.id)) ui.tables.add(d.id); refresh(); },
  as: d => { ui.as = d.as; refresh(); },
  say: (d, el) => { ui.hit = null; call('receive', { id: ui.lead, text: el.textContent }); },
  mode: d => call('setMode', { id: ui.lead, mode: d.mode }),
  result: async d => { if (await call('setStage', { id: ui.lead, stage: d.stage })) toast(d.stage === 'won' ? 'Recorded as won. It now counts on the dashboard.' : 'Recorded as no sale.'); },
  source: d => { ui.hit = d.m; ui.info = false; refresh(); },
  unbook: () => call('cancelBooking', { id: ui.lead }),
  'send-next': d => call('sendFollowUp', { id: d.id }), 'skip-next': d => call('skipFollowUp', { id: d.id }),
  delete: () => { if (!ui.deleting) { ui.deleting = true; refresh(); } else { ui.deleting = ui.open = ui.info = false; call('removeLead', { id: ui.lead }); } },
  stage: d => { ui.stage = d.stage; ui.limit = 40; refresh(); }, see: d => { ui.stage = d.stage; ui.board = false; refresh(); },
  layout: d => { ui.board = !!d.board; refresh(); }, more: () => { ui.limit += 60; refresh(); },
  week: d => { ui.week = +d.n ? ui.week + +d.n : 0; refresh(); },
  block: d => call('toggleSlot', { start: +d.at }),
  add: addForm, import: importForm, settings, close: () => dialog.close(),
  skip: async () => { const before = nudges(); if (await call('advance', { hours: 24 })) { const n = nudges() - before; toast(n > 0 ? `One day later. ${n} automatic message${n === 1 ? '' : 's'} went out.` : 'One day later. Nothing was due.'); } },
  copy: () => copyText(csv(), 'Copied. Paste it into a spreadsheet.'),
  'copy-code': d => copyText($(d.from).textContent, 'Copied.'),
  'undo-playbook': () => { ui.playbook = null; refresh(); },
  reset: async () => { dialog.close(); try { await backend.reset(); Object.assign(ui, { playbook: null, drafts: {}, lead: null, week: 0 }); toast('The demo is back to its starting point.'); refresh(); } catch (e) { toast(e.message); } },
  logout: () => backend.logout(),
};
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el) acts[el.dataset.act]?.(el.dataset, el); });

// Drag a card to another column to move the lead. The stage list in the conversation does the same by keyboard.
document.addEventListener('dragstart', e => { const c = e.target.closest?.('.tile'); if (c) { dragging = c.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.dataset.id); c.classList.add('held'); } });
document.addEventListener('dragover', e => { const col = dragging && e.target.closest?.('[data-drop]'); for (const x of main.querySelectorAll('.over')) if (x !== col) x.classList.remove('over'); if (col) { e.preventDefault(); col.classList.add('over'); } });
document.addEventListener('drop', e => { const col = dragging && e.target.closest?.('[data-drop]'); if (!col) return; e.preventDefault(); const l = s.state.leads.find(l => l.id === dragging); dragging = null; if (l && l.stage !== col.dataset.drop) call('setStage', { id: l.id, stage: col.dataset.drop }).then(ok => ok && toast(`${l.name} moved to ${stageName(col.dataset.drop)}.`)); });
document.addEventListener('dragend', () => { dragging = null; refresh(); });

document.addEventListener('toggle', e => { const f = e.target.dataset?.field; if (f) { if (e.target.open) ui.editing = f; else if (ui.editing === f) ui.editing = null; } }, true);
function setPath(path, value) { const keys = path.split('.'), last = keys.pop(); let o = ui.playbook; for (const k of keys) o = o[k]; o[last] = value; }
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { ui.q = t.value; ui.limit = 40; refresh(); }
  if ('draft' in t.dataset) ui.drafts[t.id] = t.value;
  if (t.dataset.path) setPath(t.dataset.path, ['number', 'range'].includes(t.type) ? (t.value === '' ? null : +t.value) : t.value);
  if (t.dataset.list) setPath(t.dataset.list, t.value.split(',').map(x => x.trim()).filter(Boolean));
  if (t.dataset.path || t.dataset.list) { $('impact').innerHTML = impact(); drawCharts(); if (t.id === 'pb-t') $('pb-tv').textContent = `${t.value} points`; }
});
document.addEventListener('change', e => {
  const { id, value } = e.target;
  if (id === 'channel' || id === 'sort') { ui[id] = value; refresh(); }
  if (id === 'theme') { try { localStorage.setItem('foyer-theme', value); } catch {} applyTheme(value); }
  if (id === 'stage') call('setStage', { id: ui.lead, stage: value });
  if (id === 'agent') { backend.setAgent(value); toast(value === 'claude' ? 'Claude answers from now on. Your Claude account may ask you to allow it.' : 'The built-in agent answers from now on.'); refresh(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.closest('.write')) { e.preventDefault(); e.target.form.requestSubmit(); } });
document.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target, data = Object.fromEntries(new FormData(form)), id = ui.lead;
  if (form.dataset.form === 'write') {
    const box = form.querySelector('textarea'), text = box.value.trim(); if (!text) return;
    ui.hit = null; box.value = ''; delete ui.drafts[box.id];
    const done = await call(ui.as === 'customer' && s.demo ? 'receive' : 'reply', { id, text });
    if (!done && !ui.drafts[box.id]) { ui.drafts[box.id] = text; refresh(); } // nothing typed is ever lost
  }
  if (form.dataset.form === 'fix') { if (await call('correct', { id, field: form.dataset.field, value: form.querySelector('input,select').value })) { ui.editing = null; refresh(); } }
  if (form.dataset.form === 'book') await call('book', { id, start: +$('slot').value });
  if (form.dataset.form === 'note') { const k = `note-${id}`; if (await call('setNote', { id, text: $(k).value })) { delete ui.drafts[k]; toast('Note saved.'); } }
  if (form.dataset.form === 'playbook') { if (await call('savePlaybook', { playbook: ui.playbook })) { ui.playbook = null; toast('Rules saved. Every lead has been scored again.'); refresh(); } }
  if (form.dataset.form === 'add') { dialog.close(); const known = new Set(s.state.leads.map(l => l.id)); const job = call('addLead', data); if (!s.server) { const l = backend.snapshot().state.leads.find(l => !known.has(l.id)); if (l) acts.open({ id: l.id }); } const r = await job; if (r) acts.open({ id: r.value }); }
  if (form.dataset.form === 'import') { const rows = parseRows(data.rows); if (!rows.length) return toast('No rows found. Start each line with a name.'); dialog.close(); let n = 0; for (const r of rows) if (await call('addLead', r)) n++; toast(`Imported ${n} of ${rows.length} leads.`); }
  if (form.dataset.form === 'login') { try { await backend.login(data.password); location.reload(); } catch (err) { toast(err.message); } }
});
function signIn() { root.dataset.view = 'signin'; main.innerHTML = '<form class="signin card" data-form="login"><h2>Sign in to Foyer</h2><label>Team password<input id="password" name="password" type="password" autocomplete="current-password" required></label><button class="go">Sign in</button></form>'; $('password').focus(); }
addEventListener('hashchange', () => { main.scrollTop = 0; refresh(); });
setInterval(() => { const c = document.querySelector('.clock span'); if (c && s) c.textContent = `${day(backend.snapshot().now)}, ${timeText(backend.snapshot().now)}`; }, 20_000);
if (theme() !== 'system') applyTheme(theme());
startTooltips();
backend.start(refresh).catch(e => e.status === 401 ? signIn() : (main.innerHTML = `<p class="empty">Foyer could not start: ${esc(e.message)}</p>`));
