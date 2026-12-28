// Every screen, as functions from the current snapshot to markup. Nothing here changes any data.
import { STAGES, CHANNELS, Workspace } from './core/workspace.js';
import { evaluate, describe } from './core/score.js';
import { checkPlaybook } from './core/playbook.js';
import { daySlots, openSlots, slotText, timeText } from './core/calendar.js';
import { metrics, scoreSpread, budgetOf } from './core/metrics.js';
import { icon } from './icons.js';
import { stacked, area, spark, heat, histogram, ring, tip, money, PARTS } from './charts.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const VIEWS = {
  dashboard: ['Dashboard', 'dash'], inbox: ['Inbox', 'inbox'], leads: ['Leads', 'users'], calendar: ['Calendar', 'cal'], 'follow-ups': ['Follow-ups', 'send'], agent: ['Agent', 'bot'], channels: ['Channels', 'plug'],
};
const CHANNEL_ICON = { Website: 'globe', WhatsApp: 'whatsapp', Instagram: 'insta', SMS: 'sms', Email: 'mail' };
const FIELD_ICON = { scope: 'hammer', budget: 'wallet', timeline: 'clock', area: 'pin', owner: 'house' };

let s, ui;
export const use = (snapshot, state) => { s = snapshot; ui = state; };
export const stageName = id => STAGES.find(x => x.id === id).label;
export const day = t => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const apart = t => Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date(s.now).setHours(0, 0, 0, 0)) / 864e5);
const when = t => { const d = apart(t); return `${d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d === -1 ? 'Yesterday' : day(t)}, ${timeText(t).replace(' ', '\u00a0')}`; };
const mid = t => when(t).replace(/^T/, 't');
const brief = t => { const d = apart(t); return d === 0 ? timeText(t) : d === -1 ? 'Yesterday' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
const lastAt = l => l.log.at(-1)?.at ?? l.createdAt;
export const options = (list, chosen) => list.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(chosen) ? ' selected' : ''}>${esc(t)}</option>`).join('');
export const helper = () => new Workspace({ state: s.state, clock: () => s.now - s.state.offset }); // read-only questions about the snapshot
export const byNeed = (a, b) => !!b.flag - !!a.flag || lastAt(b) - lastAt(a);
const matches = l => !ui.q || `${l.name} ${l.contact} ${l.log.map(m => m.kind === 'event' ? '' : m.text).join(' ')}`.toLowerCase().includes(ui.q.toLowerCase());
const score = l => evaluate(s.state.playbook, l.facts).score;

export const avatar = (l, size = '') => `<span class="av ${size}" data-tone="${[...l.name].reduce((n, c) => n + c.charCodeAt(0), 0) % 6}" aria-hidden="true">${esc(l.name.split(/\s+/).slice(0, 2).map(w => [...w][0]).join('').toUpperCase())}</span>`;
const pill = l => l.flag ? '<span class="pill need"><i></i>Needs you</span>' : `<span class="pill ${l.stage}"><i></i>${stageName(l.stage)}</span>`;
const chan = c => `<span class="chan">${icon(CHANNEL_ICON[c], 15)}${c}</span>`;
const card = (title, sub, body, { cls = '', side = '' } = {}) => `<section class="card ${cls}"><div class="card-h"><div><h3>${title}</h3>${sub ? `<p>${sub}</p>` : ''}</div>${side}</div>${body}</section>`;
const page = (title, sub, side, body) => `<div class="page"><div class="head"><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${side ? `<div class="row">${side}</div>` : ''}</div>${body}</div>`;
const empty = (name, text) => `<div class="empty">${icon(name, 26)}<p>${text}</p></div>`;
const tableOf = (heads, rows) => `<div class="scroll"><table class="plain"><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

/* ---------- Dashboard ---------- */
// A chart that can be switched to the table of its numbers. app.js draws the chart once its width is known.
function chart(id, title, sub, legend, table, cls) {
  const on = ui.tables.has(id);
  return card(title, sub, on ? table : `${legend}<div class="plot" data-chart="${id}"></div>`, { cls, side: `<button class="ghost sq" data-act="table" data-id="${id}" aria-pressed="${on}" title="${on ? 'Show the chart' : 'Show the numbers'}" aria-label="${on ? 'Show the chart' : 'Show the numbers'}">${icon(on ? 'chart' : 'table', 17)}</button>` });
}
let M;
export function draw(id, width) {
  if (id === 'perDay') return stacked(M.perDay, width);
  if (id === 'value') return area(M.perDay, width);
  if (id === 'spread') return histogram(scoreSpread(ui.playbook ?? s.state.playbook, s.state.leads), (ui.playbook ?? s.state.playbook).threshold, width);
  return '';
}
function change(now, before, asPoints) {
  if (before === undefined) return '';
  const d = asPoints ? Math.round((now - before) * 100) : before ? Math.round((now - before) / before * 100) : null;
  if (d === null) return '<span class="delta">New</span>';
  return `<span class="delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}" title="Compared with the ${ui.days} days before">${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)}${asPoints ? ' pts' : '%'}</span>`;
}
function dashboard() {
  M = metrics(s.state, s.now, { days: ui.days, channel: ui.channel });
  const { now: n, before: b } = M, L = s.state.leads, waiting = L.filter(l => l.flag), h = new Date(s.now).getHours();
  const group = k => { const size = Math.ceil(M.perDay.length / 12), out = []; for (let i = 0; i < M.perDay.length; i += size) out.push(M.perDay.slice(i, i + size).reduce((t, d) => t + d[k], 0)); return out; };
  const tile = (ic, label, value, delta, line) => `<section class="card kpi"><p>${icon(ic, 17)}${label}</p><strong>${value}</strong><div>${delta}${spark(line)}</div></section>`;
  const visits = L.filter(l => l.booking && l.booking.start > s.now).sort((x, y) => x.booking.start - y.booking.start).slice(0, 5);
  const labels = s.state.playbook.fields.map(f => f.label), feed = L.flatMap(l => l.log.filter(m => m.by === 'follow-up' || m.kind === 'event' && !labels.some(x => m.text.startsWith(x + ':'))).map(m => ({ m, l }))).sort((x, y) => y.m.at - x.m.at).slice(0, 8);
  const feedIcon = m => /^Visit (booked|moved)/.test(m.text) ? 'booked' : m.by === 'follow-up' ? 'send' : /^Handed|took over/.test(m.text) ? 'hand' : /Won$/.test(m.text) ? 'trophy' : /stop/i.test(m.text) ? 'ban' : 'check';
  const top = M.funnel[0][1], most = Math.max(...M.reasons.map(r => r[1]), 1), mostC = Math.max(...M.channels.map(c => c.enquiries), 1);
  const legend = `<div class="legend">${PARTS.map(([, c, t]) => `<span><i class="${c}"></i>${t}</span>`).join('')}</div>`;
  const filters = `<div class="seg" role="group" aria-label="Period">${[[7, '7 days'], [14, '14 days'], [30, '30 days']].map(([d, t]) => `<button data-act="days" data-d="${d}" aria-pressed="${ui.days === d}">${t}</button>`).join('')}</div><select id="channel" aria-label="Channel">${options([['all', 'All channels'], ...CHANNELS.map(c => [c, c])], ui.channel)}</select>`;
  return page(`Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}`, `Here is what the agent did for ${esc(s.state.playbook.business)}.`, filters,
    `${waiting.length ? `<button class="notice" data-act="open" data-id="${waiting[0].id}">${icon('hand', 20)}<span><strong>${waiting.length === 1 ? `${esc(waiting[0].name)} needs a person` : `${waiting.length} conversations need a person`}</strong><span>${esc(waiting[0].flag)}</span></span><em>Open${icon('right', 16)}</em></button>` : ''}
  <div class="kpis">${tile('chat', 'New enquiries', n.enquiries, change(n.enquiries, b?.enquiries), group('enquiries'))}${tile('gauge', 'Qualified', Math.round(n.rate * 100) + '%', change(n.rate, b?.rate, true), group('qualified').map((q, i) => q / (group('enquiries')[i] || 1)))}${tile('booked', 'Visits booked', n.visits, change(n.visits, b?.visits), group('visits'))}${tile('wallet', 'Qualified budget', money(n.value), change(n.value, b?.value), group('value'))}</div>
  <div class="grid">
  ${chart('perDay', 'Enquiries by day', 'What became of everyone who wrote in', legend, tableOf(['Day', 'Qualified', 'In conversation', 'Not going ahead'], M.perDay.map(d => [day(d.day), d.qualified, d.open, d.closed])), 'w8')}
  ${card('From enquiry to sale', `${M.funnel[4][1]} won, worth ${money(M.wonValue)}`, `<ol class="funnel">${M.funnel.map(([t, v], i) => `<li ${tip([t, ['c1', v, 'leads'], ['', top ? Math.round(v / top * 100) + '%' : '0%', 'of all enquiries']])} tabindex="0"><span>${t}</span><b>${v}</b><i><u style="width:${top ? v / top * 100 : 0}%"></u></i>${i ? `<em>${M.funnel[i - 1][1] ? Math.round(v / M.funnel[i - 1][1] * 100) : 0}% of the step before</em>` : ''}</li>`).join('')}</ol>`, { cls: 'w4' })}
  ${chart('value', 'Qualified budget, running total', `${money(n.value)} from ${n.qualified} qualified leads`, '', tableOf(['Day', 'Added', 'Total'], M.perDay.map(d => [day(d.day), money(d.value), money(d.running)])), 'w6')}
  ${card(`${Math.round(M.afterHours * 100)}% wrote when you were closed`, 'Enquiries by day and time. The agent answers at any hour.', heat(M.heat) + `<div class="scale"><span>Fewer</span><i></i><span>More</span></div>`, { cls: 'w6' })}
  ${card('Channels', 'Enquiries, and how many qualified', `<ul class="bars">${M.channels.map(c => `<li tabindex="0" ${tip([c.channel, ['c1', c.enquiries, 'enquiries'], ['', c.qualified, 'qualified'], ['', c.visits, 'visits'], ['', money(c.value), 'budget']])}><span>${chan(c.channel)}</span><i><u style="width:${c.enquiries / mostC * 100}%"></u></i><b>${c.enquiries}</b><em>${Math.round(c.rate * 100)}%</em></li>`).join('') || '<li class="dim">No enquiries in this period.</li>'}</ul>`, { cls: 'w4' })}
  ${card('Why people did not go ahead', 'So you know what to change', `<ul class="bars plainbars">${M.reasons.slice(0, 8).map(([r, v]) => `<li><span>${esc(r)}</span><i><u class="c0" style="width:${v / most * 100}%"></u></i><b>${v}</b></li>`).join('') || '<li class="dim">Nobody has dropped out.</li>'}</ul>`, { cls: 'w4' })}
  ${card('Next visits', '', visits.length ? `<ul class="people">${visits.map(l => `<li><button data-act="open" data-id="${l.id}">${avatar(l)}<span><strong>${esc(l.name)}</strong><span>${esc(['scope', 'area'].filter(k => l.facts[k]).map(k => describe(s.state.playbook.fields.find(f => f.id === k), l.facts[k])).join(', '))}</span></span><time>${when(l.booking.start)}</time></button></li>`).join('')}</ul>` : empty('cal', 'No visits coming up.'), { cls: 'w4', side: '<button class="link" data-act="go" data-view="calendar">Calendar</button>' })}
  ${card('Latest activity', `${M.messages.automatic} of ${M.messages.all} messages in this period went out automatically`, `<ul class="feed">${feed.map(({ m, l }) => `<li><button data-act="open" data-id="${l.id}"><i>${icon(feedIcon(m), 15)}</i><span><strong>${esc(l.name)}</strong> ${esc(m.kind !== 'event' ? 'Follow-up sent' : m.text.startsWith('Handed to the team') ? 'Handed to the team' : m.text)}</span><time>${brief(m.at)}</time></button></li>`).join('')}</ul>`, { cls: 'w12' })}</div>`);
}

/* ---------- Inbox ---------- */
function gate(l) {
  const p = s.state.playbook, e = evaluate(p, l.facts);
  const word = { blocked: `Ruled out: ${e.blocker ? describe(e.blocker, l.facts[e.blocker.id]).toLowerCase() : ''}`, low: 'Cannot reach the pass mark', qualified: 'Qualified', unclear: 'A person needs to decide', open: e.score >= p.threshold ? 'Enough points, one must-know left' : `${p.threshold - e.score} more points to qualify` }[e.status];
  return `<div class="gate"><div class="gate-t"><strong>${e.score}</strong><span>points</span><b class="${e.status}">${esc(word)}</b></div><div class="bar" role="img" aria-label="${e.score} points, pass mark ${p.threshold}">${e.parts.map(x => `<i class="${x.blocked ? 'no' : ''}" style="flex:${x.field.weight || .01}" ${tip([x.field.label, ['c1', `${Math.round(x.points)} of ${x.field.weight}`, 'points'], ['', describe(x.field, x.fact), '']])}><u style="width:${x.blocked || !x.field.weight ? 0 : x.points / x.field.weight * 100}%"></u></i>`).join('')}<span class="pass" style="left:${p.threshold}%"><span>Pass mark ${p.threshold}</span></span></div>
  <div class="names">${e.parts.map(x => `<span style="flex:${x.field.weight || .01}">${esc(x.field.label)}</span>`).join('')}</div></div>`;
}
function suggestions(l) {
  const e = evaluate(s.state.playbook, l.facts), asked = l.asked && !l.facts[l.asked] ? l.asked : null;
  if (l.booking) return ['Can we move it to another day?', 'How long does a remodel take?', 'Please cancel the visit'];
  if (e.status === 'qualified') { const t = helper().stillOpen(l)[0]; return [...(t ? [`${new Date(t).toLocaleDateString('en-US', { weekday: 'long' })} at ${timeText(t)} works`] : []), 'Do you have an afternoon?', 'Is the visit free?', 'Not right now']; }
  if (e.status === 'blocked') return ['We just bought a place in Toronto', 'Can I speak to someone?'];
  const say = { scope: ['The whole kitchen', 'New cabinets and counters'], budget: ['Around 45k', "I'm not sure yet"], timeline: ['In about 2 months', 'No rush'], area: ['North York', 'Hamilton'], owner: ['Yes, we own it', 'No, we rent'] };
  return [...(say[asked] ?? ['Full remodel, around 50k', 'We own a house in Etobicoke']), 'How much does it cost?', 'Can I speak to a real person?'];
}
const BOXES = { all: ['All', () => true], need: ['Needs you', l => !!l.flag], open: ['Open', l => ['new', 'qualifying', 'qualified'].includes(l.stage)], booked: ['Booked', l => l.stage === 'booked'] };
function inbox() {
  const box = BOXES[ui.box], leads = s.state.leads.filter(l => matches(l) && box[1](l)).sort(byNeed), l = s.state.leads.find(x => x.id === ui.lead);
  const list = `<aside class="list" data-scroll="list" aria-label="Conversations"><div class="list-h"><label class="find">${icon('search', 16)}<input id="q" type="search" placeholder="Search conversations" aria-label="Search conversations" value="${esc(ui.q)}"></label><div class="tabs">${Object.entries(BOXES).map(([k, [t, f]]) => `<button data-act="box" data-box="${k}" aria-pressed="${ui.box === k}">${t}${k === 'all' ? '' : ` <b>${s.state.leads.filter(f).length}</b>`}</button>`).join('')}</div></div>${leads.slice(0, 80).map(x => {
    const m = x.log.findLast(m => m.kind !== 'event');
    return `<button class="lead" data-act="open" data-id="${x.id}"${x.id === ui.lead ? ' aria-current="true"' : ''}>${avatar(x)}<span class="lead-b"><span><strong>${esc(x.name)}</strong><time>${brief(lastAt(x))}</time></span><span class="say">${m ? (m.kind === 'in' ? '' : '<b>Us:</b> ') + esc(m.text) : 'No messages yet'}</span><span>${pill(x)}<span class="dim">${icon(CHANNEL_ICON[x.channel], 14)}</span></span></span></button>`;
  }).join('') || empty('inbox', ui.q ? 'No conversation matches that search.' : 'Nothing here. That is good news.')}${leads.length > 80 ? '<p class="more">Search to find older conversations.</p>' : ''}</aside>`;
  if (!l) return `<div class="inbox">${list}${empty('chat', 'Add a lead to start a conversation.')}</div>`;
  const customer = ui.as === 'customer' && s.demo, busy = s.busy.has(l.id), first = l.name.split(' ')[0], closed = !customer && l.optedOut;
  let lastDay = '';
  const log = l.log.map((m, i) => {
    const d = day(m.at), head = d !== lastDay ? `<span class="stamp-day">${apart(m.at) === 0 ? 'Today' : d}</span>` : ''; lastDay = d;
    if (m.kind === 'event') return `${head}<span class="did">${icon(/^Visit/.test(m.text) ? 'booked' : m.by === 'human' ? 'user' : m.by === 'agent' ? 'check' : 'shield', 14)}<span>${esc(m.text)}</span></span>`;
    const next = l.log[i + 1], who = m.kind === 'in' ? '' : { agent: 'Agent, ', human: 'You, ', 'follow-up': 'Automatic follow-up, ' }[m.by] ?? '';
    return `${head}<div class="msg ${m.kind} ${m.by ?? ''}${ui.hit === m.id ? ' hit' : ''}"${ui.hit === m.id ? ' id="hit"' : ''}>${esc(m.text)}</div>${!next || next.kind !== m.kind || next.by !== m.by ? `<span class="stamp ${m.kind}">${who}${timeText(m.at)}${m.failed ? '. <b>Not delivered</b>' : ''}</span>` : ''}`;
  }).join('');
  return `<div class="inbox${ui.open ? ' open' : ''}${ui.info ? ' info' : ''}">${list}
  <section class="talk" aria-label="Conversation with ${esc(l.name)}"><div class="talk-h"><button class="ghost sq back" data-act="back" aria-label="All conversations">${icon('left')}</button>${avatar(l, 'big')}<div><h2>${esc(l.name)}</h2><p>${chan(l.channel)}<span class="${l.mode === 'human' ? 'flag' : ''}">${l.mode === 'agent' ? 'Agent is handling this' : 'With your team'}</span></p></div>
    <div class="row"><button data-act="info" class="only-narrow">Details</button><button data-act="mode" data-mode="${l.mode === 'agent' ? 'human' : 'agent'}">${icon(l.mode === 'agent' ? 'hand' : 'bot', 17)}${l.mode === 'agent' ? 'Take over' : 'Give back to agent'}</button></div></div>
    ${l.flag ? `<p class="flagbar">${icon('hand', 16)}<span>${esc(l.flag)}</span></p>` : ''}${gate(l)}
  <div class="log" id="log" data-scroll="log" aria-live="polite">${log || empty('chat', 'No messages yet.')}${busy ? '<span class="typing" aria-label="Agent is writing"><i></i><i></i><i></i></span>' : ''}</div>
  <form class="write" data-form="write">${customer ? `<div class="try">${suggestions(l).map(t => `<button type="button" data-act="say">${esc(t)}</button>`).join('')}</div>` : ''}
    <div class="box"><textarea id="write-${l.id}-${customer ? 'c' : 't'}" data-draft rows="1" aria-label="Message" placeholder="${closed ? 'This customer asked for no more messages' : customer ? `Type what ${esc(first)} might say` : `Reply to ${esc(first)}`}"${closed ? ' disabled' : ''}></textarea><div>${s.demo ? `<span class="seg" role="group" aria-label="Write as">${[['customer', `As ${first}`], ['human', 'As the team']].map(([v, t]) => `<button type="button" data-act="as" data-as="${v}" aria-pressed="${(customer ? 'customer' : 'human') === v}">${esc(t)}</button>`).join('')}</span>` : ''}<span class="dim hint">${customer ? 'Demo: see how the agent answers' : l.mode === 'agent' ? 'Replying takes over from the agent' : ''}</span><button class="go"${closed ? ' disabled' : ''}>${icon('send', 16)}Send</button></div></div></form></section>${panel(l)}</div>`;
}
function panel(l) {
  const p = s.state.playbook, e = evaluate(p, l.facts), ws = helper(), past = l.booking && l.booking.start < s.now;
  const facts = e.parts.map(({ field: f, fact, points, blocked }) => {
    const id = `fix-${l.id}-${f.id}`, raw = !fact ? '' : fact.unsure ? 'unsure' : fact.value;
    const input = f.type === 'choice' ? `<select class="grow" aria-label="${esc(f.label)}" id="${id}">${options([['', 'Not asked yet'], ...f.options.map(o => [o.id, o.label]), ['unsure', 'Not sure']], raw)}</select>`
      : `<input class="grow" aria-label="${esc(f.label)}" id="${id}" value="${esc(raw)}" placeholder="${{ money: 'Dollars, such as 40000', months: 'Months from now, such as 3', place: 'Town or area' }[f.type]}">`;
    return `<details data-field="${f.id}"${ui.editing === f.id ? ' open' : ''}><summary>${icon(FIELD_ICON[f.id] ?? 'list', 17)}<span><small>${esc(f.label)}</small><b class="${fact ? '' : 'dim'}">${esc(describe(f, fact))}</b></span><span class="${blocked ? 'flag' : 'dim'}">${fact ? (blocked ? 'Rules out' : `${Math.round(points)}/${f.weight}`) : `0/${f.weight}`}</span></summary>
      <form data-form="fix" data-field="${f.id}">${fact?.quote ? `<p class="quote">${icon('quote', 14)}<span>${esc(fact.quote)}${fact.source ? ` <button type="button" class="link" data-act="source" data-m="${esc(fact.source)}">Show message</button>` : ''}</span></p>` : fact ? '<p class="dim">Entered by the team</p>' : ''}<div class="row">${input}<button>Save</button></div></form></details>`;
  }).join('');
  const free = openSlots(p, ws.taken(l), s.now).slice(0, 24), f = l.followUp;
  const visit = l.booking ? `<p class="visit">${icon('booked', 20)}<span><strong>${esc(slotText(l.booking.start))}</strong><span>${past ? 'This visit has happened' : esc(p.visit)}</span></span></p>${past ? (['won', 'lost'].includes(l.stage) ? `<p class="dim">Recorded as ${stageName(l.stage).toLowerCase()}.</p>` : `<p>How did it go?</p><div class="row"><button class="go" data-act="result" data-stage="won">${icon('trophy', 16)}Won</button><button data-act="result" data-stage="lost">No sale</button></div>`) : '<div class="row"><button data-act="unbook">Cancel visit</button></div>'}`
    : `<form data-form="book" class="row"><select id="slot" class="grow" aria-label="Visit time">${options(free.map(t => [t, `${day(t)}, ${timeText(t)}`]))}</select><button${free.length ? '' : ' disabled'}>Book</button></form>`;
  return `<aside class="panel" data-scroll="panel" aria-label="Lead details"><button class="link back info" data-act="info">Back to conversation</button>
  <section><h3>Contact</h3><p style="overflow-wrap:anywhere">${esc(l.contact || 'No contact details')}</p><p class="dim">First wrote ${when(l.createdAt).replace(/^Y/, 'y').replace(/^T/, 't')}</p></section>
  <section class="facts"><h3>What we know</h3>${facts}</section>
  <section><h3>Visit</h3>${visit}</section>
  <section><h3>Next automatic message</h3>${f ? `<p class="dim">${when(f.at)}</p><p class="preview">${esc(ws.followUpText(l))}</p><div class="row"><button data-act="send-next" data-id="${l.id}">Send now</button><button class="ghost" data-act="skip-next" data-id="${l.id}">Skip</button></div>` : '<p class="dim">Nothing scheduled.</p>'}</section>
  <section><label>Stage<select id="stage">${options([['auto', l.locked ? 'Let the score decide' : `Automatic: ${stageName(l.stage)}`], ...STAGES.map(x => [x.id, x.label])], l.locked ? l.stage : 'auto')}</select></label>
  <form data-form="note"><label>Private note<textarea id="note-${l.id}" data-draft rows="3">${esc(l.note)}</textarea></label><div class="row"><button>Save note</button><button type="button" class="link" data-act="delete">${ui.deleting ? 'Delete for good?' : 'Delete lead'}</button></div></form></section></aside>`;
}

/* ---------- Leads ---------- */
function leads() {
  const p = s.state.playbook, all = s.state.leads.filter(l => matches(l) && (ui.channel === 'all' || l.channel === ui.channel)), sorts = { recent: (a, b) => lastAt(b) - lastAt(a), score: (a, b) => score(b) - score(a), value: (a, b) => budgetOf(p, b) - budgetOf(p, a), name: (a, b) => a.name.localeCompare(b.name) };
  const rows = all.filter(l => ui.board || ui.stage === 'all' || l.stage === ui.stage).sort(sorts[ui.sort]), shown = rows.slice(0, ui.limit);
  const next = l => l.booking && l.booking.start > s.now ? `Visit ${mid(l.booking.start)}` : l.booking && l.stage === 'booked' ? 'Record how the visit went' : l.followUp ? `Message ${mid(l.followUp.at)}` : l.mode === 'human' ? 'With your team' : '';
  const short = t => apart(t) === 0 ? 'today' : apart(t) === 1 ? 'tomorrow' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const soon = l => l.booking && l.booking.start > s.now ? `Visit ${short(l.booking.start)}` : l.booking && l.stage === 'booked' ? 'Visit done' : l.followUp ? `Message ${short(l.followUp.at)}` : '';
  const value = l => budgetOf(p, l) ? money(budgetOf(p, l)) : '<span class="dim">Unknown</span>', scope = l => { const f = p.fields.find(f => f.id === 'scope'); return f && l.facts.scope ? esc(describe(f, l.facts.scope)) : ''; };
  const table = `<div class="tabs stages">${[['all', 'All', all.length], ...STAGES.map(x => [x.id, x.label, all.filter(l => l.stage === x.id).length])].map(([id, t, n]) => `<button data-act="stage" data-stage="${id}" aria-pressed="${ui.stage === id}">${t} <b>${n}</b></button>`).join('')}</div>
  <section class="card flush"><table class="leads"><thead><tr><th>Lead</th><th>Stage</th><th>Score</th><th>Budget</th><th>Channel</th><th>Next step</th><th>Last activity</th></tr></thead><tbody>${shown.map(l => `<tr data-act="open" data-id="${l.id}"><td><span class="who">${avatar(l)}<span><button class="name">${esc(l.name)}</button><small>${esc(l.contact)}</small></span></span></td><td>${pill(l)}</td><td>${ring(score(l), p.threshold, 38)}</td><td class="num">${value(l)}</td><td>${chan(l.channel)}</td><td>${next(l) || '<span class="dim">None</span>'}</td><td class="dim">${brief(lastAt(l))}</td></tr>`).join('') || `<tr><td colspan="7">${empty('users', 'No leads match these filters.')}</td></tr>`}</tbody></table>${rows.length > shown.length ? `<p class="more"><button data-act="more">Show more of ${rows.length}</button></p>` : ''}</section>`;
  const board = `<div class="board" data-scroll="board">${STAGES.map(x => { const here = rows.filter(l => l.stage === x.id), sum = here.reduce((n, l) => n + budgetOf(p, l), 0); return `<section data-drop="${x.id}" aria-label="${x.label}"><header><span class="pill ${x.id}"><i></i>${x.label}</span><b>${here.length}</b><small>${sum ? money(sum) : ''}</small></header>${here.slice(0, 12).map(l => `<div class="tile" draggable="true" data-act="open" data-id="${l.id}"><span class="who">${avatar(l)}<span><button class="name">${esc(l.name)}</button><small>${scope(l) || esc(l.channel)}</small></span>${ring(score(l), p.threshold, 36)}</span><span class="tile-f"><b>${budgetOf(p, l) ? money(budgetOf(p, l)) : ''}</b><small>${l.flag ? '<span class="flag">Needs you</span>' : soon(l) || brief(lastAt(l))}</small></span></div>`).join('')}${here.length > 12 ? `<button class="ghost" data-act="see" data-stage="${x.id}">See all ${here.length}</button>` : ''}</section>`; }).join('')}</div>`;
  return page('Leads', `${all.length} in total, ${money(all.filter(l => ['qualified', 'booked'].includes(l.stage)).reduce((n, l) => n + budgetOf(p, l), 0))} of budget in play`, `<button data-act="import">${icon('up', 17)}Import</button>${s.server ? `<a class="button" href="api/leads.csv" download>${icon('down', 17)}Export</a>` : `<button data-act="copy">${icon('copy', 17)}Copy CSV</button>`}`,
    `<div class="row filters"><label class="find grow">${icon('search', 16)}<input id="q" type="search" placeholder="Search names, contacts and messages" aria-label="Search leads" value="${esc(ui.q)}"></label><select id="channel" aria-label="Channel">${options([['all', 'All channels'], ...CHANNELS.map(c => [c, c])], ui.channel)}</select><select id="sort" aria-label="Sort by">${options([['recent', 'Latest activity'], ['score', 'Highest score'], ['value', 'Largest budget'], ['name', 'Name']], ui.sort)}</select><span class="seg" role="group" aria-label="Layout"><button data-act="layout" data-board="" aria-pressed="${!ui.board}">${icon('table', 16)}Table</button><button data-act="layout" data-board="1" aria-pressed="${!!ui.board}">${icon('board', 16)}Board</button></span></div>${ui.board ? board : table}`);
}

/* ---------- Calendar ---------- */
function calendar() {
  const p = s.state.playbook, t = new Date(s.now), monday = new Date(t.getFullYear(), t.getMonth(), t.getDate() - (t.getDay() + 6) % 7 + ui.week * 7);
  const days = [...Array(7)].map((_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)).filter(d => p.hours.days.includes(d.getDay()));
  const booked = new Map(s.state.leads.filter(l => l.booking).map(l => [l.booking.start, l])), slots = days.flatMap(d => daySlots(p, d)), full = slots.filter(x => booked.has(x)).length, open = slots.filter(x => x > s.now && !booked.has(x) && !s.state.blocked.includes(x)).length;
  return page(`${monday.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} to ${days.at(-1).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`, `${full} visit${full === 1 ? '' : 's'} booked, ${open} time${open === 1 ? '' : 's'} open. The agent offers open times to qualified leads only.`,
    `<button class="sq" data-act="week" data-n="-1" aria-label="Previous week">${icon('left')}</button><button data-act="week" data-n="0">This week</button><button class="sq" data-act="week" data-n="1" aria-label="Next week">${icon('right')}</button>`,
    `<div class="card week" style="--days:${days.length}">${days.map(d => `<section class="${d.toDateString() === t.toDateString() ? 'today' : ''}"><h3><span>${d.toLocaleDateString('en-US', { weekday: 'short' })}</span><b>${d.getDate()}</b></h3>${daySlots(p, d).map(at => {
      const l = booked.get(at), off = s.state.blocked.includes(at), gone = at < s.now;
      if (l) return `<button class="slot has ${l.stage}" data-act="open" data-id="${l.id}"><time>${timeText(at)}</time><strong>${esc(l.name)}</strong><span>${esc(['scope', 'area'].filter(k => l.facts[k]).map(k => describe(p.fields.find(f => f.id === k), l.facts[k])).join(', '))}</span>${gone ? `<em>${l.stage === 'booked' ? 'Record the result' : stageName(l.stage)}</em>` : ''}</button>`;
      return `<button class="slot${off ? ' off' : ''}" data-act="block" data-at="${at}"${gone ? ' disabled' : ''} title="${gone ? '' : off ? 'Open this time again' : 'Block this time off'}"><time>${timeText(at)}</time><span>${off ? 'Blocked off' : gone ? 'Not used' : 'Open'}</span></button>`;
    }).join('')}</section>`).join('')}</div><p class="dim">Select an open time to block it off. Select a visit to see the conversation behind it.</p>`);
}

/* ---------- Follow-ups ---------- */
function followUps() {
  const ws = helper(), p = s.state.playbook, due = s.state.leads.filter(l => l.followUp).sort((a, b) => a.followUp.at - b.followUp.at);
  const kind = f => f.kind === 'reminder' ? ['booked', 'Visit reminder'] : f.kind === 'check-in' ? ['clock', 'Later check-in'] : ['send', `Follow-up ${f.step + 1} of ${p.followUps.length}`];
  const groups = [['Today', l => apart(l.followUp.at) <= 0], ['Tomorrow', l => apart(l.followUp.at) === 1], ['This week', l => apart(l.followUp.at) > 1 && apart(l.followUp.at) < 7], ['Later', l => apart(l.followUp.at) >= 7]];
  // Did following up work? Count people who wrote again after an automatic nudge.
  const nudge = l => { const i = l.log.findIndex(m => m.by === 'follow-up'); return l.log.slice(0, i).some(m => /^Visit booked/.test(m.text)) ? -1 : i; }; // a visit reminder is not a nudge
  const nudged = s.state.leads.filter(l => nudge(l) >= 0), back = nudged.filter(l => l.log.slice(nudge(l)).some(m => m.kind === 'in'));
  const item = l => { const [ic, t] = kind(l.followUp); return `<article class="due"><button class="who" data-act="open" data-id="${l.id}">${avatar(l)}<span><strong>${esc(l.name)}</strong><small>${when(l.followUp.at)}</small></span></button><div><span class="kind">${icon(ic, 14)}${t}</span><p>${esc(ws.followUpText(l))}</p></div><div class="row"><button data-act="send-next" data-id="${l.id}">Send now</button><button class="ghost" data-act="skip-next" data-id="${l.id}">Skip</button></div></article>`; };
  return page('Follow-ups', `Messages stop the moment a customer replies, and never go out at night.`, '',
    `<div class="stats"><section class="card"><strong>${due.length}</strong><span>waiting to go out</span></section><section class="card"><strong>${s.state.leads.reduce((n, l) => n + l.log.filter(m => m.by === 'follow-up').length, 0)}</strong><span>sent so far</span></section><section class="card"><strong>${back.length}</strong><span>of ${nudged.length} quiet people wrote back</span></section></div>
    ${due.length ? groups.map(([t, f]) => { const here = due.filter(f); return here.length ? card(t, '', here.slice(0, 25).map(item).join('') + (here.length > 25 ? `<p class="more">and ${here.length - 25} more after these</p>` : ''), { cls: 'dues', side: `<span class="count">${here.length}</span>` }) : ''; }).join('') : card('', '', empty('send', 'Nothing is waiting. New follow-ups appear here when a customer goes quiet.'))}`);
}

/* ---------- Agent ---------- */
export function impact() {
  const p = ui.playbook, bad = checkPlaybook(p);
  if (bad.length) return `<p class="flag"><strong>Fix before saving</strong></p>${bad.map(b => `<p>${esc(b)}</p>`).join('')}`;
  const pass = (book, l) => evaluate(book, l.facts).status === 'qualified', now = s.state.leads.filter(l => pass(s.state.playbook, l)), next = s.state.leads.filter(l => pass(p, l));
  const names = a => esc(a.slice(0, 4).map(l => l.name).join(', ')) + (a.length > 4 ? ` and ${a.length - 4} more` : ''), gain = next.filter(l => !now.includes(l)), lose = now.filter(l => !next.includes(l));
  return `<p><strong class="huge">${next.length}</strong> of ${s.state.leads.length} leads qualify with these rules</p>${gain.length ? `<p>Newly in: ${names(gain)}</p>` : ''}${lose.length ? `<p class="flag">Dropped: ${names(lose)}</p>` : ''}${!gain.length && !lose.length ? '<p class="dim">Same leads as now.</p>' : ''}`;
}
function agent() {
  const p = ui.playbook ??= structuredClone(s.state.playbook), L = s.state.leads, all = metrics(s.state, s.now, { days: 3650 });
  const num = (id, path, v, extra = '') => `<input id="${id}" type="number" data-path="${path}" value="${v}" ${extra}>`;
  const steps = [['chat', 'Someone writes in', 'From your site, WhatsApp, Instagram, SMS or email', `${L.length} enquiries`], ['bot', 'The agent asks', 'One question at a time, in plain words', `${all.answers.toLocaleString('en-US')} answers saved`], ['gauge', 'Rules give a score', `Each answer earns points. ${s.state.playbook.threshold} is a pass`, `${all.now.qualified} qualified`], ['booked', 'A visit is booked', 'Only for leads that pass, only in open times', `${all.now.visits} visits`], ['send', 'Quiet leads get a nudge', `${p.followUps.length} messages, then a later check-in`, `${all.messages.followUps} sent`]];
  return `<form class="page" data-form="playbook"><div class="head"><div><h2>Agent</h2><p>How it works, and the rules it follows. Change them here in plain words.</p></div><div class="row"><button type="button" data-act="undo-playbook">Undo changes</button><button class="go">${icon('check', 17)}Save changes</button></div></div>
  <ol class="flow card">${steps.map(([ic, t, d, n]) => `<li><i>${icon(ic, 20)}</i><strong>${t}</strong><span>${d}</span><b>${n}</b></li>`).join('')}</ol>
  <div class="promise card">${icon('shield', 22)}<p><strong>What the agent can never do:</strong> set a score, book someone who has not passed, offer a taken time, save an answer the customer did not give, or message someone who said stop.</p></div>
  <div class="grid"><div class="w8 stackup">
  ${card('Questions', 'Points must add up to 100', p.fields.map((f, i) => `<div class="crit"><strong>${icon(FIELD_ICON[f.id] ?? 'list', 18)}${esc(f.label)}</strong><div><textarea id="pb-q${i}" rows="2" data-path="fields.${i}.question" aria-label="${esc(f.label)} question">${esc(f.question)}</textarea>${f.accepts ? `<label>Areas you serve<textarea id="pb-a${i}" rows="2" data-list="fields.${i}.accepts">${esc(f.accepts.join(', '))}</textarea></label>` : ''}${f.gate ? '<small class="dim">Must be answered. The wrong answer rules a lead out, whatever the score.</small>' : ''}</div><label>Points${num('pb-w' + i, `fields.${i}.weight`, f.weight, 'min="0" max="100"')}</label></div>`).join(''))}
  ${card('When a customer goes quiet', '', p.followUps.map((f, i) => `<div class="crit"><strong>Message ${i + 1}</strong><textarea id="pb-f${i}" rows="3" data-path="followUps.${i}.text" aria-label="Follow-up ${i + 1}">${esc(f.text)}</textarea><label>Days later${num('pb-d' + i, `followUps.${i}.afterDays`, f.afterDays, 'min="1" max="365"')}</label></div>`).join('') + `<div class="crit"><strong>Later check-in</strong><textarea id="pb-c" rows="3" data-path="checkInText" aria-label="Later check-in">${esc(p.checkInText)}</textarea><label>Days later${num('pb-cd', 'checkInDays', p.checkInDays, 'min="1" max="365"')}</label></div>`)}
  ${card('Your business', 'The agent states these facts and nothing it has made up', `<div class="stackup"><label>Business name<input id="pb-n" data-path="business" value="${esc(p.business)}"></label>${p.faqs.map((q, i) => `<label>Fact ${i + 1}<textarea id="pb-k${i}" rows="2" data-path="faqs.${i}.answer">${esc(q.answer)}</textarea></label>`).join('')}</div>`)}</div>
  <aside class="w4 sticky">${card('Pass mark', 'Drag it to see who would qualify', `<div class="plot" data-chart="spread"></div><label class="slide"><span id="pb-tv">${p.threshold} points</span><input id="pb-t" type="range" min="1" max="100" data-path="threshold" value="${p.threshold}"></label><div id="impact" class="stackup" aria-live="polite">${impact()}</div>`)}</aside></div></form>`;
}

/* ---------- Channels ---------- */
function channels() {
  const L = s.state.leads, count = c => L.filter(l => l.channel === c).length, origin = s.server ? location.origin : 'https://your-foyer-address';
  const snippet = `<script src="${origin}/widget.js" async></script>`;
  const about = { Website: ['Chat bubble on your own site', s.server ? 'Ready' : 'Needs the server', true], WhatsApp: ['Through your provider or n8n', 'Webhook'], Instagram: ['Through your provider or n8n', 'Webhook'], SMS: ['Through Twilio or n8n', 'Webhook'], Email: ['Through a mail automation', 'Webhook'] };
  const sample = JSON.stringify({ id: 'message-123', from: '+14165550142', name: 'Priya Raman', channel: 'WhatsApp', text: 'Hi, we want a new kitchen' }, null, 2);
  return page('Channels', 'Where enquiries come from, and how to connect each one.', '',
    `<div class="chans">${CHANNELS.map(c => `<section class="card"><i>${icon(CHANNEL_ICON[c], 22)}</i><h3>${c}</h3><p class="dim">${about[c][0]}</p><div><b>${count(c)}</b> enquiries<span class="pill ${about[c][2] && s.server ? 'qualified' : 'new'}"><i></i>${about[c][1]}</span></div></section>`).join('')}</div>
  <div class="grid">${card('Add the chat to your website', 'Paste this before the end of the page. A chat bubble appears in the corner.', `<pre><code id="snippet">${esc(snippet)}</code></pre><div class="row"><button class="go" data-act="copy-code" data-from="snippet">${icon('copy', 16)}Copy</button>${s.server ? `<a class="button" href="chat.html" target="_blank" rel="noopener">Open the customer chat</a>` : '<span class="dim">This demo runs in your browser, so the chat needs the full app.</span>'}</div>`, { cls: 'w6' })}
  ${card('Connect WhatsApp, SMS and the rest', 'Send each incoming message here. Replies are posted back to your address.', `<pre><code id="hook">POST ${esc(origin)}/hooks/inbound\n\n${esc(sample)}</code></pre><div class="row"><button data-act="copy-code" data-from="hook">${icon('copy', 16)}Copy</button><span class="dim">Requests are signed with your WEBHOOK_SECRET. The README has the details.</span></div>`, { cls: 'w6' })}</div>`);
}

export const screens = { dashboard, inbox, leads, calendar, 'follow-ups': followUps, agent, channels };
