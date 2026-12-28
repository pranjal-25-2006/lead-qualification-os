// Pulls answers out of ordinary messages without a model. Used by the scripted agent.
// Every answer comes back with the exact words it was taken from.

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = w => new RegExp(`(?<![\\w'])${escapeRe(w)}(?![\\w])`, 'i');
export const tidy = s => String(s).replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();

const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, couple: 2, 'a couple': 2, few: 3, 'a few': 3 };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const SEASONS = { spring: 3, summer: 6, fall: 9, autumn: 9, winter: 12 };

export function readMoney(text, asked) {
  const re = /(\$)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k\b|thousand\b|grand\b)?(?!\s*(?:%|months?|weeks?|days?|years?|am\b|pm\b|sq|ft|feet|x\b|:|st\b|nd\b|rd\b|th\b|people|kids))/gi;
  const hits = [...text.matchAll(re)].map(m => ({ m, n: parseFloat(m[2].replace(/,/g, '')), unit: !!m[3], sign: !!m[1] || m[2].includes(',') }))
    .filter(h => !/\d/.test(text[h.m.index + h.m[0].length] ?? ''));
  if (!hits.length) return null;
  const strong = hits.filter(h => h.unit || h.sign);
  const talksMoney = asked || /budget|spend|afford|around|dollars/i.test(text);
  if (!strong.length && !talksMoney) return null;
  let first = strong[0] ?? hits[0], quote = first.m[0].trim();
  // "30-40k" and "30 to 40k": use the low end, and borrow the unit from the high end.
  const range = text.match(/\$?\s*(\d+(?:\.\d+)?)\s*(k|thousand|grand)?\s*(?:-|–|to|and)\s*\$?\s*(\d+(?:\.\d+)?)\s*(k\b|thousand\b|grand\b)/i);
  if (range) return { value: parseFloat(range[1]) * 1000, quote: range[0].trim() };
  let value = first.n * (first.unit ? 1000 : 1);
  if (!first.unit && !first.sign) {
    if (value < 5) return null;
    if (value < 1000) value *= 1000; // "about 40" in answer to a budget question
  }
  return value >= 500 ? { value, quote } : null;
}

export function readMonths(text, asked, now) {
  const t = text.toLowerCase(), hit = (m, value) => ({ value, quote: text.substr(m.index, m[0].length).trim() });
  let m;
  if ((m = /\b(asap|as soon as (?:possible|we can|you can)|right away|immediately|straight away|this month|yesterday)\b/.exec(t))) return hit(m, 0);
  if ((m = /\bnext month\b/.exec(t))) return hit(m, 1);
  if ((m = /\b(\d+|a couple(?: of)?|a few|couple(?: of)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|an?)(?:\s*(?:-|to|or)\s*(?:\d+|\w+))?\s+(week|month|year)s?\b(?! (?:old|ago|warranty))/.exec(t))) {
    const w = m[1].replace(/ of$/, ''), n = /^\d+$/.test(w) ? +w : NUMBERS[w];
    if (n) return hit(m, m[2] === 'week' ? n / 4.3 : m[2] === 'year' ? n * 12 : n);
  }
  if ((m = /\b(no rush|no hurry|someday|some day|just looking|just browsing|eventually|year after next)\b/.exec(t))) return hit(m, 18);
  if ((m = /\bnext year\b/.exec(t))) return hit(m, Math.max(1, 12 - new Date(now).getMonth() + 3));
  const until = month => (month - new Date(now).getMonth() + 12) % 12;
  if ((m = new RegExp(`\\b(${MONTHS.filter(x => x !== 'may' && x !== 'march').join('|')})\\b`).exec(t))) return hit(m, until(MONTHS.indexOf(m[1])));
  if ((m = /\b(?:in|by|before|around|this|next|early|late|for) (may|march)\b/.exec(t)) || (asked && (m = /\b(may|march)\b/.exec(t)))) return hit(m, until(MONTHS.indexOf(m[1])));
  if ((m = /\b(spring|summer|fall|autumn|winter)\b/.exec(t))) return hit(m, until(SEASONS[m[1]] % 12));
  if (asked && (m = /\b(now|soon|ready)\b/.exec(t))) return hit(m, 1);
  return null;
}

export function readChoice(field, text, asked) {
  let best = null;
  for (const o of field.options) for (const w of o.words) {
    const m = wordRe(w).exec(text);
    if (m && (!best || w.length > best.w.length)) best = { value: o.id, quote: m[0], w };
  }
  if (best) return { value: best.value, quote: best.quote };
  if (asked && field.yes) {
    const yes = /^(yes|yep|yeah|yup|sure|we do|i do|correct|of course)\b/i.exec(text), no = /^(no|nope|nah|not yet|we don't|i don't)\b/i.exec(text);
    if (yes) return { value: field.yes, quote: yes[0] };
    if (no) return { value: field.no, quote: no[0] };
  }
  return null;
}

export function readPlace(field, text, asked) {
  for (const p of [...field.accepts].sort((a, b) => b.length - a.length)) {
    const m = wordRe(p).exec(text);
    if (m) return { value: p, quote: m[0] };
  }
  for (const p of field.known ?? []) {
    const m = wordRe(p).exec(text);
    if (m) return { value: p, quote: m[0] };
  }
  if (asked) {
    const rest = text.replace(/^(?:(?:it's|its|it is|we're|we are|i'm|i am|the house is|the home is|we live|i live)\s+)?(?:(?:in|near|just outside|over in)\s+)?/i, '').replace(/[.!].*$/, '').trim();
    if (rest && rest.split(' ').length <= 3 && /^[A-Z]/.test(rest)) return { value: rest, quote: rest };
  }
  return null;
}

export const isUnsure = t => /\b(not sure|no idea|don't know|dont know|unsure|haven't decided|have not decided|hard to say|you tell me)\b/i.test(t);

export function readAll(playbook, text, askedId, now) {
  text = tidy(text);
  const found = [];
  for (const f of playbook.fields) {
    const asked = f.id === askedId;
    const r = f.type === 'money' ? readMoney(text, asked)
      : f.type === 'months' ? readMonths(text, asked, now)
      : f.type === 'choice' ? readChoice(f, text, asked)
      : readPlace(f, text, asked);
    if (r) found.push({ field: f.id, ...r });
  }
  return found;
}

export const wants = {
  stop: t => /^\s*(stop|unsubscribe|opt out|remove me)\b[\s.!]*(?:messag|text|please|$)/i.test(t),
  person: t => /\b(real person|a human|speak (?:to|with) (?:someone|a person|somebody)|talk to (?:someone|a person|somebody)|call me|manager)\b/i.test(t),
  later: t => /\b(not (?:right )?now|not interested right now|maybe later|bad time|get back to you|on hold|check back)\b/i.test(t),
  never: t => /\b(not interested|no longer|went with (?:someone|another)|found someone|changed (?:my|our) mind)\b/i.test(t),
  cancel: t => /\bcancel\b/i.test(t),
  move: t => /\b(reschedule|move (?:it|the|my|our)|different (?:time|day)|another (?:time|day)|can't make|cannot make)\b/i.test(t),
};
