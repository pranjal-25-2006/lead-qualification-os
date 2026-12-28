// Every number on the dashboard, counted from the leads themselves. Leads are counted on the day they first wrote.
import { evaluate, describe } from './score.js';

const DAY = 864e5, H = 36e5;
const startOf = t => new Date(t).setHours(0, 0, 0, 0);
const daysBack = (t, n) => { const d = new Date(startOf(t)); d.setDate(d.getDate() - n); return d.getTime(); };

export const isQualified = (playbook, l) => !!l.booking || l.stage === 'won' || evaluate(playbook, l.facts).status === 'qualified';
export const outcome = (playbook, l) => isQualified(playbook, l) ? 'qualified' : ['lost', 'nurture'].includes(l.stage) ? 'closed' : 'open';
export const budgetOf = (playbook, l) => { const f = playbook.fields.find(f => f.type === 'money'); return (f && l.facts[f.id]?.value) || 0; };

function reason(playbook, l) {
  const e = evaluate(playbook, l.facts);
  if (l.stage !== 'lost' && l.stage !== 'nurture') return null;
  if (l.optedOut) return 'Asked us to stop';
  if (l.booking) return 'No sale after the visit';
  if (e.blocker) return e.blocker.type === 'place' ? 'Outside the service area' : describe(e.blocker, l.facts[e.blocker.id]);
  if (e.status === 'low') return 'Project too small';
  return l.quiet ? 'Went quiet' : 'Asked to wait';
}

function summary(playbook, leads) {
  const qualified = leads.filter(l => isQualified(playbook, l));
  return { enquiries: leads.length, qualified: qualified.length, rate: leads.length ? qualified.length / leads.length : 0, visits: leads.filter(l => l.booking).length, value: qualified.reduce((n, l) => n + budgetOf(playbook, l), 0) };
}

export function metrics(state, now, { days = 30, channel = 'all' } = {}) {
  const { playbook } = state, all = channel === 'all' ? state.leads : state.leads.filter(l => l.channel === channel);
  const from = daysBack(now, days - 1), before = daysBack(now, days * 2 - 1);
  const leads = all.filter(l => l.createdAt >= from), first = Math.min(...state.leads.map(l => l.createdAt));
  const perDay = [...Array(days)].map((_, i) => {
    const day = daysBack(now, days - 1 - i), next = daysBack(now, days - 2 - i), here = leads.filter(l => l.createdAt >= day && l.createdAt < next);
    return { day, qualified: here.filter(l => outcome(playbook, l) === 'qualified').length, open: here.filter(l => outcome(playbook, l) === 'open').length, closed: here.filter(l => outcome(playbook, l) === 'closed').length, ...summary(playbook, here) };
  });
  let total = 0; for (const d of perDay) d.running = total += d.value;

  const { open, close, days: work } = playbook.hours, closedNow = l => { const d = new Date(l.createdAt); return !work.includes(d.getDay()) || d.getHours() < open || d.getHours() >= close; };
  const heat = [...Array(7)].map(() => Array(8).fill(0)); // Monday first, three-hour blocks
  for (const l of leads) { const d = new Date(l.createdAt); heat[(d.getDay() + 6) % 7][Math.floor(d.getHours() / 3)]++; }
  const reasons = {}; for (const l of leads) { const r = reason(playbook, l); if (r) reasons[r] = (reasons[r] ?? 0) + 1; }
  const out = leads.flatMap(l => l.log.filter(m => m.kind === 'out'));
  const won = leads.filter(l => l.stage === 'won');
  return {
    now: summary(playbook, leads),
    // A comparison only makes sense when there is data for the whole earlier period.
    before: first < before + DAY ? summary(playbook, all.filter(l => l.createdAt >= before && l.createdAt < from)) : null,
    perDay, heat, afterHours: leads.length ? leads.filter(closedNow).length / leads.length : 0,
    funnel: [['Enquired', leads.length], ['Answered a question', leads.filter(l => isQualified(playbook, l) || Object.keys(l.facts).length).length], ['Qualified', leads.filter(l => isQualified(playbook, l)).length], ['Visit booked', leads.filter(l => l.booking).length], ['Won', won.length]],
    wonValue: won.reduce((n, l) => n + budgetOf(playbook, l), 0),
    channels: [...new Set(leads.map(l => l.channel))].map(c => ({ channel: c, ...summary(playbook, leads.filter(l => l.channel === c)) })).sort((a, b) => b.enquiries - a.enquiries),
    reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]),
    messages: { all: out.length, automatic: out.filter(m => m.by !== 'human').length, followUps: out.filter(m => m.by === 'follow-up').length },
    answers: leads.reduce((n, l) => n + Object.keys(l.facts).length, 0),
    handed: leads.filter(l => l.mode === 'human').length,
  };
}

// How today's leads are spread over the score, in steps of ten.
export function scoreSpread(playbook, leads) {
  const bins = Array(10).fill(0);
  for (const l of leads) { const e = evaluate(playbook, l.facts); if (Object.keys(l.facts).length) bins[Math.min(9, Math.floor(e.score / 10))]++; }
  return bins;
}
