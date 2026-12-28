// Demo data. Every person here is invented. The conversations are not canned: each customer line is played
// through the real workspace at a past time, so scores, visits and follow-ups are what the system produced.

import { daySlots } from './calendar.js';
import { Workspace, emptyState } from './workspace.js';

const H = 36e5, D = 24 * H;
// [name, contact, channel, days ago, hour, [customer lines, each optionally [hours later, text]]]
const people = [
  ['Priya Raman', '+1 416 555 0142', 'WhatsApp', 1, 10, ["Hi! We just bought a place in Etobicoke and want to redo the whole kitchen", 'Somewhere around 50k', 'Ideally in 2 months', 'The second one works']],
  ['Daniel Osei', 'daniel.osei@example.com', 'Website', 2, 14, ['How much does a full remodel cost?', "That's fine, we have about $60,000 set aside", 'Spring, so in 3 months', 'North York', [2, 'Yes we own it'], 'The third one please']],
  ['Marta Kowalska', '+1 647 555 0118', 'SMS', 1, 13, ['Need new cabinets and counters in our condo in Mississauga', '20k', 'asap', 'Yes', 'The last one please']],
  ['Tom Adeyemi', '@tomadeyemi.home', 'Instagram', 4, 16, ['Saw your reel, love the oak kitchen. Do you work in Hamilton?']],
  ['Grace Lin', 'grace.lin@example.com', 'Email', 4, 9, ['We are renting but want to renovate the kitchen, budget 30k']],
  ['Omar Haddad', '+1 416 555 0177', 'WhatsApp', 4, 13, ['Looking to repaint and maybe change the handles', '4k at most', 'No rush']],
  ['Sofia Marchetti', '+1 905 555 0163', 'Website', 3, 12, ['Full kitchen renovation in Vaughan, we own the house', '$85,000', 'In about 4 months']],
  ['Ben Whitfield', 'ben.whitfield@example.com', 'Website', 3, 15, ['Interested in a new kitchen', "I'm not sure yet"]],
  ['Aisha Karim', '+1 647 555 0129', 'WhatsApp', 2, 10, ['Hi, do you do full remodels in Scarborough?', '35 to 45k', [1, 'We could start next month'], 'Yes we do', 'Is the visit free?']],
  ['Lucas Ferreira', '@lucasf.builds', 'Instagram', 2, 17, ['Price for a new island?', '18k', 'next year maybe']],
  ['Hannah Schultz', '+1 416 555 0191', 'SMS', 1, 11, ['We had a remodel done by you in 2024 and a drawer has come loose. Can I speak to someone?']],
  ['Noah Bergeron', 'noah.bergeron@example.com', 'Email', 1, 14, ['Hello, we own a semi in East York and want to renovate the kitchen this summer']],
  ['Mei Tanaka', '+1 647 555 0106', 'WhatsApp', 0, -2, ['Hi there, thinking about new cabinets. What would the next step be?']],
];

// Repeatable "random" numbers, so the demo looks the same every time.
const dice = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const FIRST = 'Olivia Marcus Leila Pavel Chloe Andre Nadia Victor Emily Kofi Renata Simon Yuki Hassan Claire Mateo Ingrid Rahul Tessa Dmitri Amara Julian Freya Samir Bianca Owen Zainab Lars Camille Tariq Helena Jonas Farah Miles Ewa Ravi Naomi Stefan Carmen Idris Paula Wei Astrid Bruno Salma Felix Joanna Kwame Lucia Peter Anika Rafael Mina Colin Dalia Hugo Sunita Eric Vera Malik'.split(' ');
const LAST = 'Bennett Okafor Novak Laurent Mendes Sharma Fischer Dubois Kim Rossi Haddad Larsen Costa Murphy Singh Petrov Chan Alvarez Wright Mensah Ivanov Tremblay Park Gallo Hughes Nair Berg Santos Clarke Yilmaz Romano Patel Jensen Moreau Walsh Aziz Lindqvist Ortiz Young Demir'.split(' ');
const AREAS = ['Toronto', 'Toronto', 'North York', 'Etobicoke', 'Scarborough', 'Mississauga', 'Vaughan', 'Markham', 'East York', 'Richmond Hill'];

// Two months of earlier enquiries, mostly in the evening and at weekends, as they really arrive.
function history(today) {
  const r = dice(42), pick = a => a[Math.floor(r() * a.length)], out = [];
  for (let ago = 61; ago >= 7; ago--) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ago), weekend = [0, 6].includes(day.getDay());
    const many = Math.round((weekend ? 2.6 : 1.5) * (1 + (61 - ago) / 80) * (0.35 + r() * 1.3));
    for (let n = 0; n < many; n++) {
      const hour = r() < 0.52 ? 18 + Math.floor(r() * 5) : 8 + Math.floor(r() * 10), min = Math.floor(r() * 58), x = r(), area = pick(AREAS);
      const name = `${FIRST[out.length % FIRST.length]} ${LAST[(out.length * 7 + 3 + Math.floor(out.length / 60)) % LAST.length]}`, channel = pick(['Website', 'Website', 'Website', 'WhatsApp', 'WhatsApp', 'WhatsApp', 'Instagram', 'Instagram', 'SMS', 'Email']);
      const contact = channel === 'Instagram' ? '@' + name.toLowerCase().replace(' ', '.') : ['Website', 'Email'].includes(channel) ? name.toLowerCase().replace(' ', '.') + '@example.com' : `+1 ${pick(['416', '647', '905'])} 555 01${String(out.length % 100).padStart(2, '0')}`;
      const money = `${pick([28, 32, 35, 38, 42, 45, 48, 55, 60, 65, 75, 90])}k`, start = pick(['asap', 'next month', 'In 2 months', 'In about 3 months', 'In 4 months', 'In 5 months']), choose = pick(['The first one please', 'The second one works', 'The third one please']);
      const lines = x < 0.27 ? [`Hi, we want to renovate the whole kitchen in our house in ${area}`, `Around ${money}`, start, 'Yes, we own it', choose]
        : x < 0.40 ? [`New cabinets and counters for a home in ${area}. We own it, budget is ${money}`, start, choose]
        : x < 0.50 ? [`Full remodel in ${area}, we own the place`, `About ${money}`, 'Do you have an afternoon?', [1, pick(['Not right now, we are still deciding', 'Is the visit free?'])]]
        : x < 0.61 ? ['Interested in a new kitchen', pick(["I'm not sure yet", `Maybe ${money}`]), ...(r() < 0.5 ? [[29, `Sorry for the slow reply. A full remodel, about ${money}, in ${area}`], start, 'Yes, it is our house', choose] : [])]
        : x < 0.70 ? [pick(['How much is a new kitchen?', 'Do you do full remodels?', 'Looking for ideas for a new kitchen']), ...(r() < 0.4 ? [[29, `Hi, yes still interested. New cabinets and counters in ${area}`], pick([money, "I'm not sure yet"])] : [])]
        : x < 0.79 ? [`We rent a condo in ${area} and want new cabinets`]
        : x < 0.88 ? [`Do you do kitchens in ${pick(['Hamilton', 'Barrie', 'Guelph', 'Ottawa', 'Kitchener'])}? We want a full remodel`]
        : x < 0.97 ? [pick(['Just want to repaint the cabinets', 'Need a new backsplash', 'Small refresh, new handles and paint']), pick(['3k', '5k at most', '6k'])]
        : ['Hi, saw your page', 'STOP'];
      out.push([name, contact, channel, ago, hour + min / 60, lines, r()]);
    }
  }
  return out;
}

export async function seedState(realNow = Date.now(), seq = 1) {
  let t = realNow;
  const ws = new Workspace({ state: { ...emptyState(), seq }, clock: () => t });
  const today = new Date(realNow), jobs = [];
  // Public holidays: nobody visits on Christmas Day, Boxing Day or New Year's Day.
  for (const y of [today.getFullYear(), today.getFullYear() + 1]) for (const [m, d] of [[0, 1], [11, 25], [11, 26]]) ws.state.blocked.push(...daySlots(ws.state.playbook, new Date(y, m, d)));
  const past = history(today), luck = new Map(past.map(p => [p[0] + p[3], p[6]]));
  for (const [name, contact, channel, ago, hour, lines] of [...past, ...people]) {
    let at = hour < 0 ? realNow + hour * H : new Date(today.getFullYear(), today.getMonth(), today.getDate() - ago, 0, 7).getTime() + hour * H;
    lines.forEach((line, i) => {
      const [later, text] = Array.isArray(line) ? line : [0, line];
      if (i) at += later * H + 4 * 6e4;
      jobs.push({ at, key: name + ago, name, contact, channel, text, first: !i });
    });
  }
  jobs.sort((a, b) => a.at - b.at);
  const ids = {};
  const catchUp = async until => {
    for (;;) {
      const due = Math.min(...ws.state.leads.map(l => l.followUp?.at ?? Infinity));
      if (due > until) break;
      t = due; await ws.tick();
    }
    t = until;
  };
  for (const j of jobs) {
    await catchUp(j.at);
    if (j.first) ids[j.key] = await ws.addLead({ name: j.name, contact: j.contact, channel: j.channel, message: j.text });
    else await ws.receive({ id: ids[j.key], text: j.text });
  }
  await catchUp(realNow);
  // Visits that have already happened: the team records how each one went.
  for (const [key, id] of Object.entries(ids)) {
    const l = ws.lead(id), after = l.booking && l.booking.start + 26 * H;
    if (!after || after > realNow - D) continue;
    t = after; const x = luck.get(key) ?? 0.5;
    if (x < 0.52) ws.setStage({ id, stage: 'won' }); else if (x < 0.86) ws.setStage({ id, stage: 'lost' });
  }
  t = realNow;
  return ws.state;
}
