// Scoring is plain arithmetic, never a model's opinion. The same answers always give the same score.

export function creditFor(field, fact) {
  if (!fact) return null;
  if (fact.unsure) return 0.3;
  if (field.type === 'choice') return field.options.find(o => o.id === fact.value)?.credit ?? 0;
  if (field.type === 'money') return field.bands.find(b => fact.value >= b.min)?.credit ?? 0;
  if (field.type === 'months') return field.bands.find(b => fact.value <= b.max)?.credit ?? 0;
  if (field.type === 'place') return serves(field, fact.value) ? 1 : 0;
  return 0;
}

export const serves = (field, place) => field.accepts.some(a => a.toLowerCase() === String(place).toLowerCase());

function blocked(field, fact) {
  if (!fact || fact.unsure) return false;
  if (field.type === 'place') return !serves(field, fact.value);
  return !!field.options?.find(o => o.id === fact.value)?.blocks;
}

// score:    points earned so far
// possible: the best score still reachable. Once it drops below the pass mark there is no point asking more.
export function evaluate(playbook, facts) {
  let score = 0, possible = 0;
  const parts = playbook.fields.map(field => {
    const fact = facts[field.id], credit = creditFor(field, fact);
    const points = credit === null ? 0 : field.weight * credit;
    score += points;
    possible += credit === null ? field.weight : points;
    return { field, fact, points, blocked: blocked(field, fact) };
  });
  score = Math.round(score); possible = Math.round(possible);
  const blocker = parts.find(p => p.blocked)?.field ?? null;
  const gatesKnown = parts.every(p => !p.field.gate || (p.fact && !p.fact.unsure));
  const missing = parts.filter(p => !p.fact).map(p => p.field);
  let status = 'open';
  if (blocker) status = 'blocked';
  else if (possible < playbook.threshold) status = 'low';
  else if (gatesKnown && score >= playbook.threshold) status = 'qualified';
  else if (!missing.length) status = 'unclear'; // enough points, but a must-know answer is "not sure"
  return { score, possible, parts, blocker, missing, status };
}

export function describe(field, fact) {
  if (!fact) return 'Not asked yet';
  if (fact.unsure) return 'Not sure';
  if (field.type === 'choice') return field.options.find(o => o.id === fact.value)?.label ?? String(fact.value);
  if (field.type === 'money') return '$' + Math.round(fact.value).toLocaleString('en-US');
  if (field.type === 'months') {
    const m = fact.value;
    return m < 1 ? 'As soon as possible' : m > 12 ? 'More than a year away' : `In about ${Math.round(m)} month${Math.round(m) === 1 ? '' : 's'}`;
  }
  return String(fact.value);
}
