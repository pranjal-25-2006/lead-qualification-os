// Visit slots and polite sending hours. Times are epoch milliseconds in the machine's own time zone.

const DAY = 864e5, HOUR = 36e5;
export const slotText = at => new Date(at).toLocaleString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) + ' at ' + timeText(at);
export const timeText = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\u202f/g, ' ');

export function daySlots(playbook, day) {
  const d = new Date(day);
  if (!playbook.hours.days.includes(d.getDay())) return [];
  return playbook.hours.slots.map(s => { const [h, m] = s.split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime(); });
}

// taken: a Set of slot starts that are booked or blocked off.
export function openSlots(playbook, taken, now, days = 14) {
  const out = [], d = new Date(now);
  for (let i = 0; i <= days; i++) {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
    out.push(...daySlots(playbook, day).filter(s => s > now + 3 * HOUR && !taken.has(s)));
  }
  return out;
}

// Spread the first offers over different days, so the customer gets a real choice.
export function spread(slots, n = 3) {
  const seen = new Set(), picks = [];
  for (const s of slots) {
    const k = new Date(s).toDateString();
    if (!seen.has(k)) { seen.add(k); picks.push(s); }
    if (picks.length === n) return picks;
  }
  return [...picks, ...slots.filter(s => !picks.includes(s))].slice(0, n).sort((a, b) => a - b);
}

// Never message people at night: anything outside working hours waits for the next opening time.
export function politeTime(playbook, at) {
  const { open, close } = playbook.hours, d = new Date(at);
  if (d.getHours() >= close) return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, open).getTime();
  if (d.getHours() < open) return new Date(d.getFullYear(), d.getMonth(), d.getDate(), open).getTime();
  return at;
}

export function dayBefore(playbook, at) {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, playbook.hours.open).getTime();
}
export const DAYS = DAY;

const NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Works out which slot a customer means by "Tuesday morning", "the second one" or "11 works".
export function matchSlots(text, offered, open, now) {
  const t = text.toLowerCase();
  const day = NAMES.findIndex(n => new RegExp(`\\b(${n}|${n.slice(0, 3)}|${n.slice(0, 4)})\\b`).test(t));
  const rel = /\btomorrow\b/.test(t) ? 1 : /\btoday\b/.test(t) ? 0 : -1;
  const date = /\b(\d{1,2})(?:st|nd|rd|th)\b/.exec(t) ?? /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})\b/.exec(t);
  const clock = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(t) ?? /\b(\d{1,2}):(\d{2})\b/.exec(t) ?? /\bat (\d{1,2})\b/.exec(t);
  const part = /\bmorning\b/.test(t) ? 'am' : /\bafternoon\b/.test(t) ? 'pm' : null;
  const tests = [];
  if (day >= 0) tests.push(s => new Date(s).getDay() === day);
  if (rel >= 0) { const d = new Date(now); d.setDate(d.getDate() + rel); tests.push(s => new Date(s).toDateString() === d.toDateString()); }
  if (date) tests.push(s => new Date(s).getDate() === +date[1]);
  if (clock) {
    let h = +clock[1] % 12; if (clock[3] === 'pm' || (!clock[3] && h < 8)) h += 12;
    tests.push(s => new Date(s).getHours() === h && (!clock[2] || new Date(s).getMinutes() === +clock[2]));
  }
  if (part) tests.push(s => (new Date(s).getHours() < 12) === (part === 'am'));
  const fits = list => list.filter(s => tests.every(f => f(s)));
  if (tests.length) {
    const near = fits(offered), any = near.length ? near : fits(open);
    return { asked: true, exact: any.length === 1 || (near.length === 1) || (!!clock && (day >= 0 || !!date || rel >= 0) && any.length > 0), slots: any };
  }
  const nth = /\b(first|1st|option 1|earliest|any|either|whichever|whatever)\b/.test(t) || /^\s*1\s*$/.test(t) ? 0 : /\b(second|2nd|option 2|middle)\b/.test(t) || /^\s*2\s*$/.test(t) ? 1 : /\b(third|3rd|option 3|last)\b/.test(t) || /^\s*3\s*$/.test(t) ? 2 : -1;
  if (nth >= 0 && offered[nth]) return { asked: true, exact: true, slots: [offered[nth]] };
  return { asked: false, exact: false, slots: [] };
}
