// Visits and sending hours belong to the business, so every screen shows the business's own clock, wherever the viewer is.
// A time is moved so that this browser's local clock reads what the business's clock reads at that moment, and moved back on the way out.
const formats = new Map();
function clock(at, zone) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  const p = Object.fromEntries(formats.get(zone).formatToParts(at).map(x => [x.type, +x.value]));
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second).getTime() + ((at % 1000) + 1000) % 1000;
}
const HOUR = 36e5;
export function zoneShift(zone) {
  if (!zone || zone === Intl.DateTimeFormat().resolvedOptions().timeZone) return null;
  const hours = new Map(); // the difference only changes on the hour, and a workspace holds thousands of times
  const shown = at => { const h = Math.floor(at / HOUR); if (!hours.has(h)) hours.set(h, clock(h * HOUR, zone) - h * HOUR); return at + hours.get(h); };
  const real = at => { const guess = at - (shown(at) - at); return guess - (shown(guess) - at); };
  const state = s => ({
    ...s, blocked: s.blocked.map(shown),
    leads: s.leads.map(l => ({
      ...l, createdAt: shown(l.createdAt), offered: l.offered.map(shown), log: l.log.map(m => ({ ...m, at: shown(m.at) })),
      facts: Object.fromEntries(Object.entries(l.facts).map(([k, f]) => [k, { ...f, at: shown(f.at) }])),
      booking: l.booking && { ...l.booking, start: shown(l.booking.start), bookedAt: shown(l.booking.bookedAt) },
      followUp: l.followUp && { ...l.followUp, at: shown(l.followUp.at) },
    })),
  });
  return { shown, real, state };
}
