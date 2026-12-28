// The scripted agent: no model, no key, no network. It reads answers with patterns, then uses the same
// tools as Claude. It keeps the demo working for anyone, and takes over if a Claude call fails.

import { evaluate, describe } from './score.js';
import { openSlots, spread, slotText, timeText, matchSlots, dayBefore } from './calendar.js';
import { readAll, isUnsure, wants, tidy } from './understand.js';

const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' or ' + a.at(-1);
const inWords = (field, fact) => field.options?.find(o => o.id === fact.value)?.say ?? (['choice', 'months'].includes(field.type) ? describe(field, fact).replace(/^./, c => c.toLowerCase()) : describe(field, fact));
const first = lead => lead.name.split(' ')[0];

export function offerText(slots) {
  const days = new Set(slots.map(s => new Date(s).toDateString()));
  if (days.size === 1 && slots.length > 1) return `${slotText(slots[0]).replace(/ at .*/, '')} at ${list(slots.map(timeText))}`;
  return list(slots.map(slotText));
}

export async function scriptedAgent({ ws, lead, text, run }) {
  const book = ws.state.playbook, t = tidy(text), say = [];
  const isFirst = !lead.log.some(m => m.kind === 'out');
  if (isFirst) say.push(`Hi ${first(lead)}, I'm the AI assistant at ${book.business}. Thanks for getting in touch.`);

  if (wants.person(t)) {
    run('hand_to_person', { reason: `${first(lead)} asked to speak to a person: "${t.slice(0, 120)}"` });
    return [...say, 'Of course. I have passed this to the team and someone will reply here shortly.'].join(' ');
  }

  // An existing visit: moving or cancelling comes before anything else.
  if (lead.booking) {
    if (wants.move(t) || matchSlots(t, [], openSlots(book, ws.taken(lead), ws.now()), ws.now()).asked) return moveVisit(ws, lead, t, run);
    if (wants.cancel(t)) {
      run('cancel_visit', {});
      run('pause_until_later', { days: book.checkInDays, reason: 'Customer cancelled the visit' });
      return 'No problem, I have cancelled the visit. If you would like another time later, just reply here.';
    }
  } else if (wants.never(t) || wants.later(t)) {
    run('pause_until_later', { days: book.checkInDays, reason: wants.never(t) ? 'Customer is not interested at the moment' : 'Customer said the timing is wrong' });
    return [...say, 'Understood, thanks for letting me know. I will not chase you, and I will check in once in a while. Reply any time before then.'].join(' ');
  }

  const before = evaluate(book, lead.facts).status;
  const choosing = lead.offered.length > 0 && !lead.booking;
  const slot = choosing ? matchSlots(t, lead.offered, openSlots(book, ws.taken(lead), ws.now()), ws.now()) : null;
  const found = readAll(book, t, lead.asked, ws.now()).filter(f => !(slot?.asked && ['money', 'months'].includes(book.fields.find(x => x.id === f.field).type)));
  const fresh = [];
  for (const f of found) {
    const old = lead.facts[f.field];
    // A passing keyword should not overwrite a clear earlier answer to a choice question.
    if (old && !old.unsure && lead.asked !== f.field && book.fields.find(x => x.id === f.field).type === 'choice') continue;
    const r = run('record_answer', { field: f.field, value: String(f.value), quote: f.quote });
    if (!r.error && (!old || old.value !== f.value)) fresh.push(book.fields.find(x => x.id === f.field));
  }
  const question = /\?|^(how|what|do you|can you|is|are|when)\b/i.test(t);
  const faq = question && book.faqs.find(q => q.words.some(w => new RegExp(`\\b${w}\\b`, 'i').test(t)));
  if (lead.asked && !lead.facts[lead.asked] && !faq) {
    lead.asks[lead.asked] = (lead.asks[lead.asked] ?? 0) + 1;
    if (isUnsure(t) || (lead.asks[lead.asked] >= 2 && !question)) run('record_answer', { field: lead.asked, value: 'unsure', quote: t });
  }

  const outcome = evaluate(book, lead.facts).status;
  if (fresh.length && outcome !== 'blocked') say.push(`${isFirst ? 'So far I have' : 'Got it'}: ${fresh.map(f => inWords(f, lead.facts[f.id])).join(', ')}.`);
  if (faq) say.push(faq.answer);
  else if (question && !fresh.length && !slot?.asked && !isFirst) { say.push('Good question. I do not want to guess, so I have noted it for our designer.'); ws.event(lead, `Question for the designer: "${t.slice(0, 160)}"`, 'agent'); }

  if (lead.booking) return [...say, `Your ${book.visit} is on ${slotText(lead.booking.start)}. See you then.`].join(' ');

  const e = evaluate(book, lead.facts);
  if (e.status === 'blocked') return [...say, e.blocker.refusal ?? 'I am sorry, this is not something we can take on.', 'Thank you for asking us, and good luck with the project.'].join(' ');
  if (e.status === 'low') {
    if (before === 'low') return [...say, 'Thanks, I have added that to your notes.'].join(' ');
    return [...say, `From what you have told me, a visit would be a little early. I will check in again in about ${book.checkInDays} days, and if your plans change before then, just reply here.`].join(' ');
  }
  if (e.status === 'unclear') {
    run('hand_to_person', { reason: 'A must-know answer is still unclear after asking twice' });
    return [...say, 'Thanks. One of our designers will take a look and reply to you here.'].join(' ');
  }
  if (e.status === 'qualified') {
    let gone = false;
    if (slot?.asked && slot.exact) {
      const r = run('book_visit', { slot: String(slot.slots[0]) });
      if (!r.error) return `You're booked: ${slotText(slot.slots[0])}. It takes about 90 minutes and a designer will come to you.${dayBefore(book, slot.slots[0]) > ws.now() ? ' I will send a reminder the day before.' : ''}`;
    }
    if (slot?.exact) gone = true; // someone else booked it, or it has passed
    if (slot?.asked && slot.slots.length && !gone) { lead.offered = spread(slot.slots); return [...say, `I can do ${offerText(lead.offered)}. Which suits you?`].join(' '); }
    const r = run('find_visit_times', {});
    if (r.error) { run('hand_to_person', { reason: 'Qualified, but there are no open visit times' }); return [...say, 'We would love to visit. The diary is full right now, so someone will reply here with a time.'].join(' '); }
    say.push(slot?.asked ? 'Sorry, that time is not available any more.' : choosing ? 'Whenever you are ready:' : `This sounds like a great fit. The next step is a free ${book.visit}.`);
    return [...say, `I have ${offerText(lead.offered)}. Which suits you?`].join(' ');
  }
  // Ask the next thing. Start with whatever has not been asked, in playbook order.
  const next = e.missing[0] ?? book.fields.find(f => f.gate && lead.facts[f.id]?.unsure);
  const again = lead.asked === next.id && !fresh.length && !faq && !isFirst;
  lead.asked = next.id;
  return [...say, again ? `A rough answer is fine. ${next.question}` : next.question].join(' ');
}

function moveVisit(ws, lead, t, run) {
  const open = openSlots(ws.state.playbook, ws.taken(lead), ws.now()).filter(s => s !== lead.booking.start);
  const m = matchSlots(t, lead.offered.filter(s => s !== lead.booking.start), open, ws.now());
  if (m.asked && m.exact) {
    const r = run('book_visit', { slot: String(m.slots[0]) });
    if (!r.error) return `Done, I have moved your visit to ${slotText(m.slots[0])}.`;
  }
  lead.offered = spread(m.slots.length ? m.slots : open);
  if (!lead.offered.length) { run('hand_to_person', { reason: 'Wants to move the visit, but no times are open' }); return 'I cannot see another open time, so someone from the team will reply here to sort it out.'; }
  return `Happy to move it. I have ${offerText(lead.offered)}. Which suits you?`;
}
