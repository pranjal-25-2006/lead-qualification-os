// The customer's side of the conversation.
const $ = id => document.getElementById(id);
let token = null, shown = '', every = 1500;
try { token = sessionStorage.getItem('foyer-chat'); } catch {}

async function ask(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error ?? 'We could not send that. Please try again.'), { status: r.status });
  return data;
}
function draw(chat) {
  every = chat.every ?? every;
  const key = JSON.stringify([chat.messages.length, chat.typing]); if (key === shown) return; shown = key;
  $('who').textContent = chat.business; $('intro').hidden = true; $('intro').style.display = 'none'; $('name').required = false; $('text').placeholder = 'Write a message';
  $('log').replaceChildren(...chat.messages.map(m => Object.assign(document.createElement('div'), { className: `msg ${m.from === 'me' ? 'out' : 'in'}`, textContent: m.text })), ...(chat.typing ? [typing()] : []));
  $('log').scrollTop = $('log').scrollHeight;
}
const typing = () => { const e = Object.assign(document.createElement('span'), { className: 'typing', role: 'img', ariaLabel: 'Writing' }); e.append(...[1, 2, 3].map(() => document.createElement('i'))); return e; };
const greeting = text => $('log').replaceChildren(Object.assign(document.createElement('div'), { className: 'msg in', textContent: text }));
async function poll() {
  if (token) try { draw(await ask('api/chat')); } catch (e) { if (e.status === 401) { token = null; try { sessionStorage.removeItem('foyer-chat'); } catch {} } }
  setTimeout(poll, document.hidden ? Math.max(every, 1500) * 7 : every);
}
$('form').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('text').value.trim(); if (!text) return;
  $('text').value = ''; $('toast').textContent = '';
  try {
    if (token) draw(await ask('api/chat', { text }));
    else { const chat = await ask('api/chat/start', { name: $('name').value, contact: $('contact').value, message: text }); token = chat.token; try { sessionStorage.setItem('foyer-chat', token); } catch {} draw(chat); }
  } catch (err) { $('text').value ||= text; $('toast').textContent = err.message; }
});
$('text').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); } });
if (!token) ask('api/business').then(b => { if (!token) { $('who').textContent = b.name; greeting(`Hello! Tell us what you have in mind and we will answer right away.`); } }).catch(() => {});
poll();
