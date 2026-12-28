// The playbook is everything a business can change without touching code:
// what to ask, how much each answer counts, what rules a lead out, and when to follow up.

export const defaultPlaybook = {
  business: 'Marlow Kitchens',
  offer: 'kitchen design and remodeling in the Toronto area',
  visit: 'home design visit',
  threshold: 65,
  fields: [
    {
      id: 'scope', label: 'Project', type: 'choice', weight: 20,
      question: 'What are you hoping to do: a full remodel, new cabinets and counters, or a smaller refresh?',
      options: [
        { id: 'full', label: 'Full remodel', credit: 1, words: ['full remodel', 'full renovation', 'full reno', 'whole kitchen', 'entire kitchen', 'gut', 'remodel', 'renovate', 'renovation', 'new kitchen', 'redo the kitchen', 'redo our kitchen', 'full', 'everything'] },
        { id: 'cabinets', label: 'Cabinets and counters', credit: 0.8, words: ['new cabinets', 'cabinets and counters', 'cabinets', 'cabinetry', 'countertops', 'counters', 'island'] },
        { id: 'refresh', label: 'Small refresh', credit: 0.2, words: ['small refresh', 'smaller refresh', 'refresh', 'repaint', 'paint', 'backsplash', 'handles', 'one cabinet', 'small job', 'repair', 'fix a'] },
      ],
    },
    {
      id: 'budget', label: 'Budget', type: 'money', weight: 30,
      question: 'Do you have a rough budget in mind?',
      bands: [{ min: 40000, credit: 1 }, { min: 25000, credit: 0.8 }, { min: 15000, credit: 0.4 }, { min: 0, credit: 0 }],
    },
    {
      id: 'timeline', label: 'Start', type: 'months', weight: 20,
      question: 'When would you like the work to start?',
      bands: [{ max: 3, credit: 1 }, { max: 6, credit: 0.8 }, { max: 12, credit: 0.4 }, { max: 999, credit: 0.1 }],
    },
    {
      id: 'area', label: 'Area', type: 'place', weight: 15, gate: true,
      question: 'Which part of the city is the home in?',
      accepts: ['Toronto', 'Etobicoke', 'North York', 'Scarborough', 'East York', 'Mississauga', 'Vaughan', 'Markham', 'Richmond Hill'],
      known: ['Hamilton', 'Ottawa', 'Barrie', 'Montreal', 'London', 'Kingston', 'Windsor', 'Guelph', 'Kitchener', 'Niagara', 'Vancouver', 'Calgary'],
      refusal: 'We only work in and around Toronto, so we would not be able to take this one on.',
    },
    {
      id: 'owner', label: 'Ownership', type: 'choice', weight: 15, gate: true,
      question: 'And do you own the home?',
      yes: 'owner', no: 'renter',
      options: [
        { id: 'owner', label: 'Owns the home', say: 'you own the home', credit: 1, words: ['i own', 'we own', 'own it', 'own the', 'homeowner', 'our own home', 'just bought', 'we bought', 'i bought', 'closing on', 'owner'] },
        { id: 'renter', label: 'Renting', say: 'you are renting', credit: 0, blocks: true, words: ["don't own", 'do not own', 'renting', 'we rent', 'i rent', 'rental', 'tenant', 'my landlord', 'our landlord'] },
      ],
      refusal: 'We need the owner of the home on board before we can design anything, so we cannot go ahead while you are renting.',
    },
  ],
  faqs: [
    { words: ['how much', 'cost', 'price', 'pricing', 'charge'], answer: 'Most full remodels we do land between $35,000 and $70,000, and cabinet and counter projects start around $15,000.' },
    { words: ['how long', 'take'], answer: 'A full remodel usually takes six to eight weeks on site, after about a month of design.' },
    { words: ['visit free', 'free', 'consultation'], answer: 'The home design visit is free and takes about 90 minutes.' },
    { words: ['warranty', 'guarantee'], answer: 'Our cabinetry carries a ten-year warranty and our labour two years.' },
    { words: ['permit', 'permits'], answer: 'If the project needs permits, we handle the applications.' },
  ],
  hours: { open: 9, close: 18, days: [1, 2, 3, 4, 5], slots: ['09:00', '11:00', '13:30', '15:30'] },
  followUps: [
    { afterDays: 1, text: 'Hi {name}, just checking you saw my last message. {next}' },
    { afterDays: 3, text: 'Hi {name}, still happy to help with your kitchen whenever suits. {next}' },
    { afterDays: 7, text: 'Hi {name}, I will leave it here for now. If the kitchen is still on your mind, reply any time and we will pick it up.' },
  ],
  checkInDays: 30,
  checkInText: 'Hi {name}, it is {business}. Last time we spoke, the timing was not quite right for your kitchen. Has anything changed?',
  reminderText: 'Hi {name}, a reminder that your {visit} is tomorrow, {slot}. Reply here if you need to move it.',
};

// Returns a list of problems in plain words. An empty list means the playbook is safe to save.
export function checkPlaybook(p) {
  const bad = [];
  const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  if (!p || typeof p !== 'object') return ['The playbook is missing.'];
  if (!String(p.business || '').trim()) bad.push('Give the business a name.');
  if (!num(p.threshold, 1, 100)) bad.push('The passing score must be between 1 and 100.');
  if (!Array.isArray(p.fields) || !p.fields.length) return [...bad, 'Keep at least one question.'];
  for (const f of p.fields) {
    if (!num(f.weight, 0, 100)) bad.push(`${f.label}: points must be between 0 and 100.`);
    if (!String(f.question || '').trim()) bad.push(`${f.label}: write the question to ask.`);
    if (f.type === 'place' && !f.accepts?.length) bad.push(`${f.label}: list at least one area you serve.`);
  }
  const total = p.fields.reduce((n, f) => n + (f.weight || 0), 0);
  if (total !== 100) bad.push(`Points add up to ${total}. They need to add up to 100.`);
  if (!Array.isArray(p.followUps) || p.followUps.some(s => !num(s.afterDays, 0.04, 365) || !String(s.text || '').trim())) bad.push('Every follow-up needs a wait in days and a message.');
  if (!num(p.checkInDays, 1, 365)) bad.push('The later check-in must be between 1 and 365 days.');
  if (!p.hours?.slots?.length || !p.hours?.days?.length) bad.push('Keep at least one visit time and one working day.');
  return bad;
}
