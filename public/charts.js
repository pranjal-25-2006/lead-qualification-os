// Small SVG charts. Each takes the width it has and returns markup; hover and keyboard details come from data-tip.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const tip = rows => `data-tip="${esc(JSON.stringify(rows))}"`; // [title, [colour class, value, label], ...]
const short = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const long = t => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const money = n => n >= 1e6 ? `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 2).replace(/\.?0+$/, '')}M` : n >= 1e4 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n).toLocaleString('en-US')}`;

function ticks(max, n = 4) {
  const raw = Math.max(max, 1) / n, p = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= raw));
  const s = Number.isInteger(step) ? step : Math.ceil(step), out = []; for (let v = 0; v < max + s; v += s) { out.push(v); if (v >= max) break; } return out;
}
const svg = (w, h, label, body) => `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="group" aria-label="${esc(label)}">${body}</svg>`;
const grid = (tk, y, w, left, fmt) => tk.map(v => `<line class="grid" x1="${left}" x2="${w}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${left - 10}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`).join('');
const dates = (rows, x, h, w) => { const every = Math.max(1, Math.ceil(rows.length / (w / 78))); return rows.map((d, i) => (rows.length - 1 - i) % every ? '' : `<text class="ax" x="${x(i)}" y="${h - 4}" text-anchor="middle">${short(d.day)}</text>`).join(''); };
// A bar with rounded top corners and a square foot.
const column = (x, y, w, h, cls, round) => h <= 0 ? '' : `<path class="${cls}" d="M${x} ${y + h}V${y + (round ? Math.min(4, h) : 0)}${round ? `q0 ${-Math.min(4, h)} 4 ${-Math.min(4, h)}h${w - 8}q4 0 4 ${Math.min(4, h)}` : `h${w}`}V${y + h}z"/>`;

export const PARTS = [['qualified', 'c1', 'Qualified'], ['open', 'c2', 'In conversation'], ['closed', 'c0', 'Not going ahead']];
export function stacked(rows, w, h = 290) {
  const left = 34, foot = 26, tk = ticks(Math.max(...rows.map(d => d.enquiries)), 4), y = v => 10 + (h - foot - 10) * (1 - v / tk.at(-1)), slot = (w - left) / rows.length, bar = Math.min(24, Math.max(5, slot * 0.62)), x = i => left + slot * (i + 0.5);
  return svg(w, h, 'Enquiries per day by outcome', grid(tk, y, w, left, v => v) + rows.map((d, i) => {
    let base = 0; const here = PARTS.filter(([k]) => d[k]);
    const bars = here.map(([k, c], n) => { const top = y(base + d[k]), bottom = y(base) - (n ? 2 : 0); base += d[k]; return column(x(i) - bar / 2, top, bar, bottom - top, c, n === here.length - 1); }).join('');
    return `<g class="mark" tabindex="0" role="img" aria-label="${long(d.day)}: ${d.enquiries} enquiries, ${d.qualified} qualified" ${tip([long(d.day), ...PARTS.map(([k, c, t]) => [c, d[k], t])])}><rect class="hit" x="${x(i) - slot / 2}" y="0" width="${slot}" height="${h - foot}"/>${bars}</g>`;
  }).join('') + dates(rows, x, h, w - left));
}

export function area(rows, w, h = 236) {
  const left = 52, right = 14, foot = 26, tk = ticks(Math.max(...rows.map(d => d.running), 1000), 4), y = v => 14 + (h - foot - 14) * (1 - v / tk.at(-1)), x = i => left + (w - left - right) * i / Math.max(1, rows.length - 1);
  const line = rows.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(d.running).toFixed(1)}`).join(''), last = rows.length - 1, slot = (w - left - right) / Math.max(1, last);
  return svg(w, h, 'Qualified budget, running total', grid(tk, y, w, left, money) + `<path class="wash" d="${line}L${x(last)} ${y(0)}L${left} ${y(0)}z"/><path class="line" d="${line}"/><circle class="dot" cx="${x(last)}" cy="${y(rows[last].running)}" r="5"/>` + rows.map((d, i) => `<g class="cross" tabindex="0" role="img" aria-label="${long(d.day)}: ${money(d.running)}" ${tip([long(d.day), ['l1', money(d.running), 'so far'], ['', d.value ? '+' + money(d.value) : 'None', 'added this day']])}><rect class="hit" x="${x(i) - slot / 2}" y="0" width="${slot}" height="${h - foot}"/><line x1="${x(i)}" x2="${x(i)}" y1="10" y2="${h - foot}"/><circle class="dot" cx="${x(i)}" cy="${y(d.running)}" r="4.5"/></g>`).join('') + dates(rows, x, h, w - left));
}

export function spark(values, w = 104, h = 34) {
  const max = Math.max(...values) || 1, x = i => 3 + (w - 8) * i / (values.length - 1), y = v => h - 4 - (h - 9) * v / max, d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  return `<svg class="spark" width="${w}" height="${h}" aria-hidden="true"><path class="wash" d="${d}L${x(values.length - 1)} ${h}L3 ${h}z"/><path class="line" d="${d}"/><circle class="dot" cx="${x(values.length - 1)}" cy="${y(values.at(-1))}" r="3.5"/></svg>`;
}

const NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], BLOCKS = ['12 AM', '3 AM', '6 AM', '9 AM', '12 PM', '3 PM', '6 PM', '9 PM'];
export function heat(rows) {
  const max = Math.max(...rows.flat(), 1);
  return `<div class="heat" role="group" aria-label="Enquiries by day and time"><span></span>${BLOCKS.map(b => `<span class="axis">${b}</span>`).join('')}${rows.map((r, d) => `<span class="axis day">${NAMES[d]}</span>${r.map((v, b) => `<i tabindex="0" role="img" aria-label="${NAMES[d]} from ${BLOCKS[b]}: ${v}" style="--v:${v ? Math.round(18 + 82 * v / max) : 0}%" ${tip([`${NAMES[d]}, ${BLOCKS[b]} to ${BLOCKS[(b + 1) % 8]}`, ['', v, v === 1 ? 'enquiry' : 'enquiries']])}></i>`).join('')}`).join('')}</div>`;
}

// Scores in steps of ten, with the pass mark drawn where it stands now.
export function histogram(bins, pass, w, h = 170) {
  const left = 30, foot = 24, tk = ticks(Math.max(...bins), 3), y = v => 24 + (h - foot - 24) * (1 - v / tk.at(-1)), at = s => left + (w - left) * s / 100, slot = (w - left) / 10, bar = Math.min(24, slot * 0.7);
  return svg(w, h, `Leads by score, pass mark ${pass}`, grid(tk, y, w, left, v => v) + bins.map((v, i) => `<g class="mark" tabindex="0" role="img" aria-label="${i * 10} to ${i * 10 + 10} points: ${v} leads" ${tip([`${i * 10} to ${i === 9 ? 100 : i * 10 + 9} points`, [i * 10 + 10 > pass ? 'c1' : 'c0', v, v === 1 ? 'lead' : 'leads']])}><rect class="hit" x="${at(i * 10)}" y="0" width="${slot}" height="${h - foot}"/>${column(at(i * 10 + 5) - bar / 2, y(v), bar, y(0) - y(v), i * 10 + 10 > pass ? 'c1' : 'c0', true)}</g>`).join('') +
    `<line class="ref" x1="${at(pass)}" x2="${at(pass)}" y1="16" y2="${h - foot}"/><text class="ref-t" x="${at(pass) + (pass > 80 ? -6 : 6)}" y="14" text-anchor="${pass > 80 ? 'end' : 'start'}">Pass mark ${pass}</text>` + [0, 20, 40, 60, 80, 100].map(s => `<text class="ax" x="${at(s)}" y="${h - 4}" text-anchor="${s === 100 ? 'end' : s ? 'middle' : 'start'}">${s}</text>`).join(''));
}

export function ring(score, pass, size = 40) {
  const r = size / 2 - 3, c = 2 * Math.PI * r;
  return `<svg class="ring ${score >= pass ? 'ok' : ''}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Score ${score}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}"/><circle class="v" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-dasharray="${c * score / 100} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/><text x="50%" y="50%" dy=".35em" text-anchor="middle">${score}</text></svg>`;
}

/* One tooltip for everything with data-tip, by pointer or keyboard. Text only, never markup. */
export function startTooltips() {
  const box = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'tip', hidden: true }));
  let on = null;
  const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  const show = (target, x, y) => {
    if (target !== on) {
      on = target; const [title, ...rows] = JSON.parse(target.dataset.tip);
      box.replaceChildren(el('p', '', title), ...rows.map(([c, v, t]) => { const row = el('div', '', ''); if (c) row.append(el('i', c, '')); row.append(el('b', '', v), el('span', '', t)); return row; }));
    }
    box.hidden = false;
    const w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = Math.max(8, Math.min(innerWidth - w - 8, x + 14)) + 'px'; box.style.top = Math.max(8, y - h - 14 < 8 ? y + 18 : y - h - 14) + 'px';
  };
  const hide = () => { on = null; box.hidden = true; };
  document.addEventListener('pointermove', e => { const t = e.target.closest?.('[data-tip]'); if (t) show(t, e.clientX, e.clientY); else if (on) hide(); });
  document.addEventListener('focusin', e => { const t = e.target.closest?.('[data-tip]'); if (t && t.matches(':focus-visible')) { const r = t.getBoundingClientRect(); show(t, r.left + r.width / 2, r.top + 20); } else hide(); });
  document.addEventListener('scroll', hide, true);
}
