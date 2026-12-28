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

export async function seedState(realNow = Date.now()) {
  let t = realNow;
  const ws = new Workspace({ state: emptyState(), clock: () => t });
  const today = new Date(realNow), jobs = [];
  // Public holidays: nobody visits on Christmas Day, Boxing Day or New Year's Day.
  for (const y of [today.getFullYear(), today.getFullYear() + 1]) for (const [m, d] of [[0, 1], [11, 25], [11, 26]]) ws.state.blocked.push(...daySlots(ws.state.playbook, new Date(y, m, d)));
  for (const [name, contact, channel, ago, hour, lines] of people) {
    let at = hour < 0 ? realNow + hour * H : new Date(today.getFullYear(), today.getMonth(), today.getDate() - ago, hour, 7).getTime();
    lines.forEach((line, i) => {
      const [later, text] = Array.isArray(line) ? line : [0, line];
      if (i) at += later * H + 4 * 6e4;
      jobs.push({ at, name, contact, channel, text, first: !i });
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
    if (j.first) ids[j.name] = await ws.addLead({ name: j.name, contact: j.contact, channel: j.channel, message: j.text });
    else await ws.receive({ id: ids[j.name], text: j.text });
  }
  await catchUp(realNow);
  return ws.state;
}
