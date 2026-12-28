import { STAGES, CHANNELS, Workspace } from './core/workspace.js';
import { evaluate, describe } from './core/score.js';
import { checkPlaybook } from './core/playbook.js';
import { daySlots, openSlots, slotText, timeText } from './core/calendar.js';
import { BrowserBackend, ServerBackend } from './backend.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const main = $('main'), dialog = $('dialog');
const backend = document.documentElement.dataset.backend === 'server' ? new ServerBackend() : new BrowserBackend();
const VIEWS = { inbox: 'Inbox', leads: 'Leads', calendar: 'Calendar', 'follow-ups': 'Follow-ups', playbook: 'Playbook', report: 'Report' };

const ui = { lead: null, as: 'customer', q: '', stage: 'all', channel: 'all', sort: 'recent', week: 0, open: false, info: false, hit: null, playbook: null, drafts: {}, editing: null, deleting: false };
let s; // latest snapshot
const view = () => VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'inbox';
const stageName = id => STAGES.find(x => x.id === id).label;
const day = t => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const when = t => { const d = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date(s.now).setHours(0, 0, 0, 0)) / 864e5); return d === 0 ? `Today, ${timeText(t)}` : d === 1 ? `Tomorrow, ${timeText(t)}` : d === -1 ? `Yesterday, ${timeText(t)}` : `${day(t)}, ${timeText(t)}`; };
const lastAt = l => l.log.at(-1)?.at ?? l.createdAt;
const options = (list, chosen) => list.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(chosen) ? ' selected' : ''}>${esc(t)}</option>`).join('');
const helper = () => new Workspace({ state: s.state, clock: () => s.now - s.state.offset }); // read-only questions about the snapshot

function toast(text) { $('toast').textContent = text; clearTimeout(toast.t); toast.t = setTimeout(() => { $('toast').textContent = ''; }, 5000); }
async function call(name, args) {
  try { return { value: await backend.call(name, args) }; }
  catch (e) { if (e.status === 401) signIn(); else toast(e.message); return null; }
}

/* ---------- Painting ---------- */
let waiting = false;
const refresh = () => { if (!waiting) { waiting = true; requestAnimationFrame(() => { waiting = false; paint(); }); } };
let seen = '';
function paint() {
  s = backend.snapshot();
  if (!s.state) return;
  const v = view(), leads = s.state.leads;
  if (!leads.some(l => l.id === ui.lead)) ui.lead = [...leads].sort(byNeed)[0]?.id ?? null;
  const flags = leads.filter(l => l.flag).length;
  $('tabs').innerHTML = Object.entries(VIEWS).map(([id, t]) => `<button data-act="go" data-view="${id}"${id === v ? ' aria-current="page"' : ''}>${t}${id === 'inbox' && flags ? `<b title="Need a person">${flags}</b>` : ''}</button>`).join('');
  $('tools').innerHTML = `<span class="clock">${day(s.now)}, ${timeText(s.now)}</span>${s.demo ? '<button data-act="skip" title="Moves the demo clock so you can see follow-ups go out">Skip a day</button>' : ''}` +
    (s.canUseClaude ? `<select id="agent" aria-label="Agent">${options([['scripted', 'Scripted agent'], ['claude', 'Claude agent']], s.agent)}</select>` : '') + (s.login ? '<button data-act="logout">Sign out</button>' : '');

  // Keep what someone is typing, where they are typing it, and how far they have scrolled.
  const f = document.activeElement, keep = f && main.contains(f) && f.id ? [f.id, f.selectionStart, f.selectionEnd] : null;
  const scroll = Object.fromEntries([...main.querySelectorAll('[data-scroll]')].map(e => [e.dataset.scroll, e.scrollTop])), top = main.scrollTop;
  main.innerHTML = { inbox, leads: leadTable, calendar, 'follow-ups': followUps, playbook, report }[v]();
  for (const e of main.querySelectorAll('[data-draft]')) if (e.id in ui.drafts) e.value = ui.drafts[e.id];
  for (const e of main.querySelectorAll('[data-scroll]')) e.scrollTop = scroll[e.dataset.scroll] ?? 0;
  main.scrollTop = top;
  if (keep && $(keep[0])) { const e = $(keep[0]); e.focus({ preventScroll: true }); try { e.setSelectionRange(keep[1], keep[2]); } catch {} }
  const log = $('log'), mark = `${ui.lead}/${log?.childElementCount}`;
  if (log && ui.hit) $('hit')?.scrollIntoView({ block: 'center' });
  else if (log && mark !== seen) log.scrollTop = log.scrollHeight;
  if (log) seen = mark;
}
const byNeed = (a, b) => !!b.flag - !!a.flag || lastAt(b) - lastAt(a);
const matches = l => !ui.q || `${l.name} ${l.contact} ${l.log.map(m => m.kind === 'event' ? '' : m.text).join(' ')}`.toLowerCase().includes(ui.q.toLowerCase());

/* ---------- Inbox ---------- */
function gate(l) {
  const p = s.state.playbook, e = evaluate(p, l.facts);
  const word = { blocked: `Ruled out by ${e.blocker?.label.toLowerCase()}`, low: 'Cannot reach the pass mark', qualified: 'Qualified', unclear: 'Needs a person to decide', open: e.score >= p.threshold ? 'Enough points, still checking a must-know' : `${p.threshold - e.score} more points to qualify` }[e.status];
  return `<div class="bar" role="img" aria-label="${e.score} points, pass mark ${p.threshold}">${e.parts.map(x => `<i class="${x.blocked ? 'no' : ''}" style="flex:${x.field.weight || .01}"><u style="width:${x.blocked ? 0 : x.field.weight ? x.points / x.field.weight * 100 : 0}%"></u></i>`).join('')}<span class="pass" style="left:${p.threshold}%"><span>Pass mark ${p.threshold}</span></span></div>
  <div class="names">${e.parts.map(x => `<span style="flex:${x.field.weight || .01}">${esc(x.field.label)}</span>`).join('')}</div><p class="small" style="margin-top:4px"><strong>${e.score} points.</strong> ${esc(word)}</p>`;
}

function suggestions(l) {
  const e = evaluate(s.state.playbook, l.facts), asked = l.asked && !l.facts[l.asked] ? l.asked : null;
  if (l.booking) return ['Can we move it to another day?', 'How long does a remodel take?', 'Please cancel the visit'];
  if (e.status === 'qualified') { const t = helper().stillOpen(l)[0]; return [...(t ? [`${new Date(t).toLocaleDateString('en-US', { weekday: 'long' })} at ${timeText(t)} works`] : []), 'Do you have an afternoon?', 'Is the visit free?', 'Not right now']; }
  if (e.status === 'blocked') return ['We just bought a place in Toronto', 'Can I speak to someone?'];
  const say = { scope: ['The whole kitchen', 'New cabinets and counters'], budget: ['Around 45k', "I'm not sure yet"], timeline: ['In about 2 months', 'No rush'], area: ['North York', 'Hamilton'], owner: ['Yes, we own it', 'No, we rent'] };
  return [...(say[asked] ?? ['Full remodel, around 50k', 'We own a house in Etobicoke']), 'How much does it cost?', 'Can I speak to a real person?'];
}

function inbox() {
  const leads = s.state.leads.filter(matches).sort(byNeed), l = s.state.leads.find(x => x.id === ui.lead);
  const list = `<aside class="list" data-scroll="list" aria-label="Conversations"><div><input id="q" type="search" placeholder="Search conversations" aria-label="Search conversations" value="${esc(ui.q)}"></div>${leads.map(x => {
    const m = x.log.findLast(m => m.kind !== 'event');
    return `<button class="lead" data-act="open" data-id="${x.id}"${x.id === ui.lead ? ' aria-current="true"' : ''}><span><strong>${esc(x.name)}</strong><span class="tag ${x.flag ? 'flag' : x.stage}">${x.flag ? 'Needs you' : stageName(x.stage)}</span></span><p>${m ? (m.kind === 'in' ? '' : 'Us: ') + esc(m.text) : 'No messages yet'}</p></button>`;
  }).join('') || '<p class="empty">No conversation matches that search.</p>'}${s.demo ? '<p class="small dim" style="padding:16px">Demo data. Everyone here is invented and the business is fictional.</p>' : ''}</aside>`;
  if (!l) return `<div class="inbox">${list}<p class="empty">Add a lead from the Leads page to start a conversation.</p></div>`;
  const busy = s.busy.has(l.id);
  let lastDay = '';
  const log = l.log.map((m, i) => {
    const d = day(m.at), head = d !== lastDay ? `<span class="stamp day">${d}</span>` : ''; lastDay = d;
    if (m.kind === 'event') return `${head}<span class="did ${m.by === 'agent' ? 'agent' : ''}">${esc(m.text)}</span>`;
    const next = l.log[i + 1], who = m.kind === 'in' ? '' : { agent: 'Agent, ', human: 'You, ', 'follow-up': 'Automatic follow-up, ' }[m.by] ?? '';
    return `${head}<div class="msg ${m.kind} ${m.by ?? ''}${ui.hit === m.id ? ' hit' : ''}"${ui.hit === m.id ? ' id="hit"' : ''}>${esc(m.text)}</div>${!next || next.kind !== m.kind || next.by !== m.by ? `<span class="stamp ${m.kind}">${who}${timeText(m.at)}${m.failed ? '. <span class="flag">Not delivered</span>' : ''}</span>` : ''}`;
  }).join('');
  const customer = ui.as === 'customer' && s.demo;
  return `<div class="inbox${ui.open ? ' open' : ''}${ui.info ? ' info' : ''}">${list}
  <section class="talk" aria-label="Conversation with ${esc(l.name)}"><div class="gate"><div class="top"><button class="link back" data-act="back">All leads</button><h2>${esc(l.name)}</h2><span class="small dim">${esc(l.channel)}</span>
    <span class="who"><button data-act="info" class="only-narrow">Details</button><button data-act="mode" data-mode="${l.mode === 'agent' ? 'human' : 'agent'}">${l.mode === 'agent' ? 'Take over' : 'Give back to agent'}</button></span></div>
    ${l.flag ? `<p class="flag small" style="margin-top:6px">${esc(l.flag)}</p>` : ''}${gate(l)}</div>
  <div class="log" id="log" data-scroll="log" aria-live="polite">${log || '<p class="did">No messages yet.</p>'}${busy ? '<span class="did agent">Agent is writing…</span>' : ''}</div>
  <form class="write" data-form="write"><div class="row">${s.demo ? `<span class="seg" role="group" aria-label="Write as">${[['customer', `Write as ${l.name.split(' ')[0]}`], ['human', 'Reply as the team']].map(([v, t]) => `<button type="button" data-act="as" data-as="${v}" aria-pressed="${(customer ? 'customer' : 'human') === v}">${esc(t)}</button>`).join('')}</span>` : ''}${!customer && l.mode === 'agent' ? '<span class="small dim">Sending a reply takes over from the agent.</span>' : ''}</div>
    ${customer ? `<div class="try">${suggestions(l).map(t => `<button type="button" data-act="say">${esc(t)}</button>`).join('')}</div>` : ''}
    <div class="send"><textarea id="write-${l.id}-${customer ? 'c' : 't'}" data-draft aria-label="Message" placeholder="${customer ? 'Type as the customer' : 'Write to ' + esc(l.name)}"${!customer && l.optedOut ? ' disabled' : ''}></textarea><button class="go"${!customer && l.optedOut ? ' disabled' : ''}>Send</button></div></form></section>${panel(l)}</div>`;
}

function panel(l) {
  const p = s.state.playbook, e = evaluate(p, l.facts), ws = helper();
  const facts = e.parts.map(({ field: f, fact, points, blocked }) => {
    const id = `fix-${l.id}-${f.id}`, raw = !fact ? '' : fact.unsure ? 'unsure' : fact.value;
    const input = f.type === 'choice' ? `<select id="${id}">${options([['', 'Not asked yet'], ...f.options.map(o => [o.id, o.label]), ['unsure', 'Not sure']], raw)}</select>`
      : `<input id="${id}" value="${esc(raw)}" placeholder="${{ money: 'Dollars, such as 40000', months: 'Months from now, such as 3', place: 'Town or area' }[f.type]}">`;
    return `<details data-field="${f.id}"${ui.editing === f.id ? ' open' : ''}><summary><b>${esc(f.label)}</b><span>${esc(describe(f, fact))}</span><span class="${blocked ? 'flag' : 'dim'}">${fact ? (blocked ? 'Rules out' : `${Math.round(points)} of ${f.weight}`) : `up to ${f.weight}`}</span></summary>
      <form data-form="fix" data-field="${f.id}">${fact?.quote ? `<p class="small dim">From <q>${esc(fact.quote)}</q>${fact.source ? ` <button type="button" class="link" data-act="source" data-m="${esc(fact.source)}">Show message</button>` : ''}</p>` : fact ? '<p class="small dim">Entered by the team</p>' : ''}<div class="send row">${input.replace('id=', 'class="grow" aria-label="' + esc(f.label) + '" id=')}<button>Save</button></div></form></details>`;
  }).join('');
  const free = openSlots(p, ws.taken(l), s.now).slice(0, 24), f = l.followUp;
  return `<aside class="panel" data-scroll="panel" aria-label="Lead details"><div><button class="link back info" data-act="info">Back to conversation</button><h3>${esc(l.name)}</h3><p class="dim" style="overflow-wrap:anywhere">${esc(l.contact || 'No contact details')}</p></div>
  <div class="facts"><h3 style="margin-bottom:10px">What we know</h3>${facts}</div>
  <div class="stack-form"><h3>Visit</h3>${l.booking ? `<p>${esc(slotText(l.booking.start))}</p><div class="row"><button data-act="unbook">Cancel visit</button></div>` : `<form data-form="book" class="row"><select id="slot" class="grow" aria-label="Visit time">${options(free.map(t => [t, `${day(t)}, ${timeText(t)}`]))}</select><button${free.length ? '' : ' disabled'}>Book</button></form>`}</div>
  <div class="stack-form"><h3>Next message</h3>${f ? `<p class="small dim">${when(f.at)}</p><p>${esc(ws.followUpText(l))}</p><div class="row"><button data-act="send-next" data-id="${l.id}">Send now</button><button data-act="skip-next" data-id="${l.id}">Skip</button></div>` : '<p class="dim">Nothing scheduled.</p>'}</div>
  <label>Stage<select id="stage">${options([['auto', l.locked ? 'Let the score decide' : `Automatic: ${stageName(l.stage)}`], ...STAGES.map(x => [x.id, x.label])], l.locked ? l.stage : 'auto')}</select></label>
  <form data-form="note" class="stack-form"><label>Private note<textarea id="note-${l.id}" data-draft rows="3">${esc(l.note)}</textarea></label><div class="row"><button>Save note</button><button type="button" class="link" data-act="delete">${ui.deleting ? 'Delete for good?' : 'Delete lead'}</button></div></form></aside>`;
}

/* ---------- Leads ---------- */
function leadTable() {
  const p = s.state.playbook, all = s.state.leads.filter(l => matches(l) && (ui.channel === 'all' || l.channel === ui.channel)), score = l => evaluate(p, l.facts).score;
  const rows = all.filter(l => ui.stage === 'all' || l.stage === ui.stage).sort({ recent: (a, b) => lastAt(b) - lastAt(a), score: (a, b) => score(b) - score(a), name: (a, b) => a.name.localeCompare(b.name) }[ui.sort]);
  return `<div class="page"><div class="head"><h2>Leads</h2><div class="row"><button class="go" data-act="add">Add lead</button><button data-act="import">Import</button>${s.server ? '<a class="button" href="api/leads.csv" download>Download CSV</a>' : '<button data-act="copy">Copy as CSV</button>'}</div></div>
  <div class="chips">${[['all', 'All', all.length], ...STAGES.map(x => [x.id, x.label, all.filter(l => l.stage === x.id).length])].map(([id, t, n]) => `<button data-act="stage" data-stage="${id}" aria-pressed="${ui.stage === id}">${t} ${n}</button>`).join('')}</div>
  <div class="row"><input id="q" class="grow" type="search" placeholder="Search names, contacts and messages" aria-label="Search leads" value="${esc(ui.q)}"><select id="channel" aria-label="Channel">${options([['all', 'All channels'], ...CHANNELS.map(c => [c, c])], ui.channel)}</select><select id="sort" aria-label="Sort by">${options([['recent', 'Latest activity'], ['score', 'Highest score'], ['name', 'Name']], ui.sort)}</select></div>
  <table class="leads"><thead><tr><th>Name</th><th>Stage</th><th>Score</th><th>Budget</th><th>Channel</th><th>Next step</th></tr></thead><tbody>${rows.map(l => {
    const b = p.fields.find(f => f.type === 'money'), n = score(l);
    return `<tr data-act="open" data-id="${l.id}"><td><button class="name">${esc(l.name)}</button><br><span class="small dim">${esc(l.contact)}</span></td><td><span class="tag ${l.flag ? 'flag' : l.stage}">${l.flag ? 'Needs you' : stageName(l.stage)}</span></td><td class="hide">${n}<span class="mini"><u style="width:${n}%"></u><s style="left:${p.threshold}%"></s></span></td><td class="hide">${b && l.facts[b.id] ? describe(b, l.facts[b.id]) : '<span class="dim">Unknown</span>'}</td><td class="hide">${l.channel}</td><td>${l.booking ? 'Visit ' + when(l.booking.start) : l.followUp ? 'Message ' + when(l.followUp.at) : l.mode === 'human' ? 'With you' : '<span class="dim">None</span>'}</td></tr>`;
  }).join('') || '<tr><td colspan="6" class="dim">No leads match these filters.</td></tr>'}</tbody></table></div>`;
}

/* ---------- Calendar ---------- */
function calendar() {
  const p = s.state.playbook, t = new Date(s.now), monday = new Date(t.getFullYear(), t.getMonth(), t.getDate() - (t.getDay() + 6) % 7 + ui.week * 7);
  const days = [...Array(7)].map((_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)).filter(d => p.hours.days.includes(d.getDay()));
  const booked = new Map(s.state.leads.filter(l => l.booking).map(l => [l.booking.start, l]));
  return `<div class="page"><div class="head"><div><h2>Visits, week of ${monday.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}</h2><p>The agent offers open times to qualified leads only. Select an open time to block it off.</p></div><div class="row"><button data-act="week" data-n="-1">Previous</button><button data-act="week" data-n="0">This week</button><button data-act="week" data-n="1">Next</button></div></div>
  <div class="week" style="--days:${days.length}">${days.map(d => `<section class="${d.toDateString() === t.toDateString() ? 'today' : ''}"><h3>${day(d)}</h3>${daySlots(p, d).map(at => {
    const l = booked.get(at), off = s.state.blocked.includes(at);
    if (l) return `<button class="slot has" data-act="open" data-id="${l.id}"><span>${timeText(at)}</span><strong>${esc(l.name)}</strong><span>${esc(Object.values(p.fields).filter(f => ['scope', 'area'].includes(f.id) && l.facts[f.id]).map(f => describe(f, l.facts[f.id])).join(', '))}</span></button>`;
    return `<button class="slot${off ? ' off' : ''}" data-act="block" data-at="${at}"${at < s.now ? ' disabled' : ''}><span>${timeText(at)}</span><span>${off ? 'Blocked off' : at < s.now ? 'Passed' : 'Open'}</span></button>`;
  }).join('')}</section>`).join('')}</div></div>`;
}

/* ---------- Follow-ups ---------- */
function followUps() {
  const ws = helper(), due = s.state.leads.filter(l => l.followUp).sort((a, b) => a.followUp.at - b.followUp.at), p = s.state.playbook;
  const kind = f => f.kind === 'reminder' ? 'Visit reminder' : f.kind === 'check-in' ? 'Later check-in' : `Follow-up ${f.step + 1} of ${p.followUps.length}`;
  return `<div class="page"><div class="head"><div><h2>${due.length} message${due.length === 1 ? '' : 's'} waiting to go out</h2><p>They stop the moment a customer replies, and never go out before ${p.hours.open}:00 or after ${p.hours.close}:00.</p></div></div><div>${due.map(l => `<article class="due"><div><strong>${when(l.followUp.at)}</strong><br><span class="small dim">${kind(l.followUp)}</span></div><div><button class="link" style="min-height:0;padding:0" data-act="open" data-id="${l.id}">${esc(l.name)}</button><p>${esc(ws.followUpText(l))}</p></div><div class="row"><button data-act="send-next" data-id="${l.id}">Send now</button><button data-act="skip-next" data-id="${l.id}">Skip</button></div></article>`).join('') || '<p class="empty">Nothing is waiting. New follow-ups appear here when a customer goes quiet.</p>'}</div></div>`;
}

/* ---------- Playbook ---------- */
function impact() {
  const p = ui.playbook, bad = checkPlaybook(p);
  if (bad.length) return `<h3>Fix before saving</h3>${bad.map(b => `<p class="flag">${esc(b)}</p>`).join('')}`;
  const pass = (book, l) => evaluate(book, l.facts).status === 'qualified', now = s.state.leads.filter(l => pass(s.state.playbook, l)), next = s.state.leads.filter(l => pass(p, l));
  const names = a => a.map(l => esc(l.name)).join(', '), gain = next.filter(l => !now.includes(l)), lose = now.filter(l => !next.includes(l));
  return `<h3>With these rules</h3><p><span class="big">${next.length}</span> of ${s.state.leads.length} leads qualify</p>${gain.length ? `<p>Newly in: <strong>${names(gain)}</strong></p>` : ''}${lose.length ? `<p class="flag">Dropped: ${names(lose)}</p>` : ''}${!gain.length && !lose.length ? '<p class="dim">Same leads as today.</p>' : ''}`;
}
function playbook() {
  const p = ui.playbook ??= structuredClone(s.state.playbook), num = (id, path, v, extra = '') => `<input id="${id}" type="number" data-path="${path}" value="${v}" ${extra}>`;
  return `<form class="page" data-form="playbook"><div class="head"><div><h2>Playbook</h2><p>What the agent asks, how much each answer counts and when it follows up. The score is arithmetic, so changes here are exact.</p></div><div class="row"><button type="button" data-act="undo-playbook">Undo changes</button><button class="go">Save playbook</button></div></div>
  <div class="cols"><div style="display:grid;gap:32px"><label>Pass mark: ${p.threshold} points<input id="pb-t" type="range" min="1" max="100" data-path="threshold" value="${p.threshold}" style="border:0"></label>
  <div><h3 style="margin-bottom:12px">Questions</h3>${p.fields.map((f, i) => `<div class="crit"><strong>${esc(f.label)}</strong><div style="display:grid;gap:10px"><textarea id="pb-q${i}" rows="2" data-path="fields.${i}.question" aria-label="${esc(f.label)} question">${esc(f.question)}</textarea>${f.accepts ? `<label>Areas you serve<textarea id="pb-a${i}" rows="2" data-list="fields.${i}.accepts">${esc(f.accepts.join(', '))}</textarea></label>` : ''}</div><label>Points${num('pb-w' + i, `fields.${i}.weight`, f.weight, 'min="0" max="100"')}</label></div>`).join('')}</div>
  <div><h3 style="margin-bottom:12px">When a customer goes quiet</h3>${p.followUps.map((f, i) => `<div class="crit"><strong>Message ${i + 1}</strong><textarea id="pb-f${i}" rows="3" data-path="followUps.${i}.text" aria-label="Follow-up ${i + 1}">${esc(f.text)}</textarea><label>Days later${num('pb-d' + i, `followUps.${i}.afterDays`, f.afterDays, 'min="1" max="365"')}</label></div>`).join('')}
  <div class="crit"><strong>Later check-in</strong><textarea id="pb-c" rows="3" data-path="checkInText" aria-label="Later check-in">${esc(p.checkInText)}</textarea><label>Days later${num('pb-cd', 'checkInDays', p.checkInDays, 'min="1" max="365"')}</label></div></div>
  <label>Business name<input id="pb-n" data-path="business" value="${esc(p.business)}"></label>
  <div><h3 style="margin-bottom:12px">Facts the agent may state</h3>${p.faqs.map((q, i) => `<textarea id="pb-k${i}" rows="2" data-path="faqs.${i}.answer" aria-label="Fact ${i + 1}" style="margin-bottom:8px">${esc(q.answer)}</textarea>`).join('')}</div></div>
  <aside class="impact" id="impact" aria-live="polite">${impact()}</aside></div></form>`;
}

/* ---------- Report ---------- */
function report() {
  const L = s.state.leads, p = s.state.playbook, ok = l => evaluate(p, l.facts).status === 'qualified', visits = L.filter(l => l.booking).length;
  const steps = [['Enquired', L.length], ['Answered a question', L.filter(l => Object.keys(l.facts).length).length], ['Qualified', L.filter(l => ok(l) || l.booking).length], ['Visit booked', visits]];
  const out = L.flatMap(l => l.log.filter(m => m.kind === 'out')), auto = out.filter(m => m.by !== 'human').length;
  const why = {}; for (const l of L) { const e = evaluate(p, l.facts), r = l.optedOut ? 'Asked us to stop' : e.blocker ? `${e.blocker.label}: ${describe(e.blocker, l.facts[e.blocker.id])}` : e.status === 'low' ? 'Not enough points' : l.quiet ? 'Went quiet' : null; if (r) why[r] = (why[r] ?? 0) + 1; }
  return `<div class="page"><div class="head"><div><h2>${visits} of ${L.length} enquiries became a visit</h2><p>The agent and its follow-ups sent ${auto} of ${out.length} messages.</p></div>${s.server ? '' : '<button data-act="reset">Reset the demo</button>'}</div>
  <div class="funnel">${steps.map(([t, n]) => `<div><span>${t}</span><i style="width:${L.length ? n / L.length * 100 : 0}%">${n}</i></div>`).join('')}</div>
  <div class="two"><div><h3 style="margin-bottom:8px">By channel</h3><table><thead><tr><th>Channel</th><th>Enquiries</th><th>Qualified</th><th>Visits</th></tr></thead><tbody>${CHANNELS.map(c => [c, L.filter(l => l.channel === c)]).filter(([, a]) => a.length).map(([c, a]) => `<tr><td>${c}</td><td>${a.length}</td><td>${a.filter(l => ok(l) || l.booking).length}</td><td>${a.filter(l => l.booking).length}</td></tr>`).join('')}</tbody></table></div>
  <div><h3 style="margin-bottom:8px">Why others did not go ahead</h3><table><thead><tr><th>Reason</th><th>Leads</th></tr></thead><tbody>${Object.entries(why).sort((a, b) => b[1] - a[1]).map(([r, n]) => `<tr><td>${esc(r)}</td><td>${n}</td></tr>`).join('') || '<tr><td colspan="2" class="dim">Nobody yet.</td></tr>'}</tbody></table></div></div></div>`;
}

/* ---------- Dialogs ---------- */
const show = html => { dialog.innerHTML = html; dialog.showModal(); };
const addForm = () => show(`<form data-form="add"><h2>Add a lead</h2><label>Name<input id="a-name" name="name" required maxlength="80"></label><label>Phone, email or handle<input id="a-contact" name="contact" maxlength="120"></label><label>Channel<select id="a-channel" name="channel">${options(CHANNELS.map(c => [c, c]))}</select></label><label>Their first message<textarea id="a-message" name="message" rows="3" placeholder="The agent answers this straight away"></textarea></label><div class="row"><button class="go">Add lead</button><button type="button" data-act="close">Close</button></div></form>`);
const importForm = () => show('<form data-form="import"><h2>Import leads</h2><p>Paste rows from a spreadsheet: name, contact, channel, first message. The agent answers every row that has a message.</p><textarea id="i-rows" name="rows" rows="8" required aria-label="Rows" placeholder="Jo Park, +1 416 555 0133, SMS, We want a new kitchen"></textarea><div class="row"><button class="go">Import</button><button type="button" data-act="close">Close</button></div></form>');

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
const acts = {
  go: d => { location.hash = d.view; },
  open: d => { Object.assign(ui, { lead: d.id, open: true, info: false, hit: null, editing: null, deleting: false, q: view() === 'inbox' ? ui.q : '' }); location.hash = 'inbox'; refresh(); },
  back: () => { ui.open = false; refresh(); }, info: () => { ui.info = !ui.info; refresh(); },
  as: d => { ui.as = d.as; refresh(); },
  say: (d, el) => { ui.hit = null; call('receive', { id: ui.lead, text: el.textContent }); },
  mode: d => call('setMode', { id: ui.lead, mode: d.mode }),
  source: d => { ui.hit = d.m; ui.info = false; refresh(); },
  unbook: () => call('cancelBooking', { id: ui.lead }),
  'send-next': d => call('sendFollowUp', { id: d.id }), 'skip-next': d => call('skipFollowUp', { id: d.id }),
  delete: () => { if (!ui.deleting) { ui.deleting = true; refresh(); } else { ui.deleting = ui.open = ui.info = false; call('removeLead', { id: ui.lead }); } },
  stage: d => { ui.stage = d.stage; refresh(); }, week: d => { ui.week = +d.n ? ui.week + +d.n : 0; refresh(); },
  block: d => call('toggleSlot', { start: +d.at }),
  add: addForm, import: importForm, close: () => dialog.close(),
  skip: async () => { if (await call('advance', { hours: 24 })) { const n = backend.snapshot().state.leads.flatMap(l => l.log).filter(m => m.by === 'follow-up').length - acts.sent; toast(n > 0 ? `One day later. ${n} follow-up${n === 1 ? '' : 's'} went out.` : 'One day later. Nothing was due.'); } },
  copy: async () => { try { await navigator.clipboard.writeText(csv()); toast('Copied. Paste it into a spreadsheet.'); } catch { show(`<form><h2>Copy these rows</h2><textarea rows="10" readonly aria-label="CSV">${esc(csv())}</textarea><button type="button" data-act="close">Close</button></form>`); } },
  'undo-playbook': () => { ui.playbook = null; refresh(); },
  reset: async () => { ui.playbook = null; ui.drafts = {}; await backend.reset(); toast('The demo is back to its starting point.'); },
  logout: () => backend.logout(),
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.dataset.act === 'skip') acts.sent = s.state.leads.flatMap(l => l.log).filter(m => m.by === 'follow-up').length;
  acts[el.dataset.act]?.(el.dataset, el);
});
document.addEventListener('toggle', e => { const f = e.target.dataset?.field; if (f) { if (e.target.open) ui.editing = f; else if (ui.editing === f) ui.editing = null; } }, true);
function setPath(path, value) { const keys = path.split('.'), last = keys.pop(); let o = ui.playbook; for (const k of keys) o = o[k]; o[last] = value; }
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { ui.q = t.value; refresh(); }
  if ('draft' in t.dataset) ui.drafts[t.id] = t.value;
  if (t.dataset.path) setPath(t.dataset.path, ['number', 'range'].includes(t.type) ? (t.value === '' ? null : +t.value) : t.value);
  if (t.dataset.list) setPath(t.dataset.list, t.value.split(',').map(x => x.trim()).filter(Boolean));
  if (t.dataset.path || t.dataset.list) { $('impact').innerHTML = impact(); if (t.id === 'pb-t') t.parentElement.firstChild.data = `Pass mark: ${t.value} points`; }
});
document.addEventListener('change', e => {
  const { id, value } = e.target;
  if (id === 'channel' || id === 'sort') { ui[id] = value; refresh(); }
  if (id === 'stage') call('setStage', { id: ui.lead, stage: value });
  if (id === 'agent') { backend.setAgent(value); toast(value === 'claude' ? 'Claude answers from now on. Your Claude account may ask you to allow it.' : 'The scripted agent answers from now on.'); refresh(); }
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
  if (form.dataset.form === 'playbook') { if (await call('savePlaybook', { playbook: ui.playbook })) { ui.playbook = null; toast('Playbook saved. Every lead has been scored again.'); refresh(); } }
  if (form.dataset.form === 'add') { dialog.close(); const known = new Set(s.state.leads.map(l => l.id)); const job = call('addLead', data); if (!s.server) { const l = backend.snapshot().state.leads.find(l => !known.has(l.id)); if (l) acts.open({ id: l.id }); } const r = await job; if (r) acts.open({ id: r.value }); }
  if (form.dataset.form === 'import') { const rows = parseRows(data.rows); if (!rows.length) return toast('No rows found. Start each line with a name.'); dialog.close(); let n = 0; for (const r of rows) if (await call('addLead', r)) n++; toast(`Imported ${n} of ${rows.length} leads.`); }
  if (form.dataset.form === 'login') { try { await backend.login(data.password); location.reload(); } catch (err) { toast(err.message); } }
});
function signIn() { main.innerHTML = '<form class="signin" data-form="login"><h2>Sign in</h2><label>Team password<input id="password" name="password" type="password" autocomplete="current-password" required></label><button class="go">Sign in</button></form>'; $('password').focus(); }
addEventListener('hashchange', () => { main.scrollTop = 0; refresh(); });
setInterval(() => { const c = document.querySelector('.clock'); if (c && s) c.textContent = `${day(backend.snapshot().now)}, ${timeText(backend.snapshot().now)}`; }, 20_000);
backend.start(refresh).catch(e => e.status === 401 ? signIn() : (main.innerHTML = `<p class="empty">Foyer could not start: ${esc(e.message)}</p>`));
