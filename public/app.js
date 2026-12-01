'use strict';
// ===== Copilot Credit Transparency – UI =====
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (n) => nf0.format(Math.round(n));
const fmtC = (n) => { const a = Math.abs(n); return a >= 1e6 ? nf1.format(n / 1e6) + 'M' : a >= 1e4 ? nf1.format(n / 1e3) + 'K' : fmt(n); };
const pct = (a, b) => (b > 0 ? nf1.format((a / b) * 100) + '%' : '–');
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dd = (d) => (d ? d.slice(5, 7) + '-' + d.slice(8, 10) : '–');
const dFull = (d) => d || '–';

const COL = { billed: 'var(--billed)', non: 'var(--non)' };
const PAL = ['#2f6bff', '#12a594', '#f5a623', '#e5484d', '#8e4ec6', '#0091ff', '#30a46c', '#d6409f', '#ab6400', '#5b6b8c', '#00a2c7', '#a18072'];
const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PAL[h % PAL.length]; };

const DIMS = { env: 'Environment', agent: 'Agent / resource', product: 'Product', harness: 'Harness', scenario: 'Scenario', feature: 'Feature', channel: 'Channel', knowledge: 'Knowledge source', tool: 'Tool', model: 'LLM model', envType: 'Environment type', resType: 'Resource type', platform: 'Platform', date: 'Day', month: 'Month', weekday: 'Weekday' };
const dimVal = (r, k) => (k === 'month' ? r.date.slice(0, 7) || '(no date)' : k === 'weekday' ? (r.date ? WD[new Date(r.date + 'T00:00:00Z').getUTCDay()] : '(no date)') : k === 'date' ? r.date || '(summary)' : r[k]);
const FILTERS = [['env', 'Environment'], ['product', 'Product'], ['harness', 'Harness'], ['agent', 'Agent'], ['feature', 'Feature'], ['channel', 'Channel'], ['model', 'Model']];
const TABS = [['overview', 'Overview'], ['agents', 'Agents'], ['features', 'Features & models'], ['envs', 'Environments & billing'], ['insights', 'Anomalies & forecast'], ['explorer', 'Explorer'], ['settings', 'Settings']];

const S = {
  feat: [], bill: [], src: '', demo: false, tab: 'overview',
  f: { from: '', to: '', env: '', product: '', harness: '', agent: '', feature: '', channel: '', model: '' },
  set: Object.assign({ priceGo: 0.01, pricePack: 0.008, cur: '$', budget: 0, tokPer: 100 }, JSON.parse(localStorage.getItem('cct.set') || '{}')),
  sort: { agents: { k: 'total', d: -1 }, raw: { k: 'total', d: -1 } }, pivot: { row: 'agent', col: 'feature', m: 'total' }, rawQ: '', pivotCache: null,
};

// ---------- Persistence ----------
const idb = () => new Promise((ok, no) => { const r = indexedDB.open('cct', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const idbGet = async (k) => { const db = await idb(); return new Promise((ok) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); }); };
const idbSet = async (k, v) => { const db = await idb(); return new Promise((ok) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => ok(); }); };
const save = () => idbSet('data', { feat: S.feat, bill: S.bill, src: S.src, demo: S.demo }).catch(() => {});
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3500); };

// ---------- Analysis ----------
const sum = (rows, k) => rows.reduce((a, r) => a + r[k], 0);
function group(rows, kf) {
  const m = new Map();
  for (const r of rows) { const k = typeof kf === 'string' ? dimVal(r, kf) : kf(r); let g = m.get(k); if (!g) m.set(k, (g = { key: k, billed: 0, non: 0, total: 0, n: 0 })); g.billed += r.billed; g.non += r.non; g.total += r.total; g.n++; }
  return [...m.values()].sort((a, b) => b.total - a.total);
}
function dateSpan(a, b) { const out = []; const d = new Date(a + 'T00:00:00Z'), e = new Date(b + 'T00:00:00Z'); while (d <= e) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } return out; }
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const allDates = (rows) => { let lo = '9', hi = ''; for (const r of rows) if (r.date) { if (r.date < lo) lo = r.date; if (r.date > hi) hi = r.date; } return hi ? [lo, hi] : null; };
function daily(rows, span) { const m = new Map(span.map((d) => [d, { billed: 0, non: 0 }])); for (const r of rows) { const x = m.get(r.date); if (x) { x.billed += r.billed; x.non += r.non; } } return span.map((d) => m.get(d)); }
const passes = (r, f) => FILTERS.every(([k]) => !f[k] || r[k] === f[k]);
function frows(from = S.f.from, to = S.f.to) { return S.feat.filter((r) => passes(r, S.f) && (!from || !r.date || r.date >= from) && (!to || !r.date || r.date <= to)); }
function brows(from = S.f.from, to = S.f.to) { return S.bill.filter((r) => (!S.f.env || r.env === S.f.env) && (!from || !r.date || r.date >= from) && (!to || !r.date || r.date <= to)); }
function ctx() {
  const rows = frows(); const rng = allDates(rows);
  let prev = [];
  if (rng) { const L = dateSpan(rng[0], rng[1]).length; prev = frows(addDays(rng[0], -L), addDays(rng[0], -1)).filter((r) => r.date); }
  return { rows, rng, span: rng ? dateSpan(rng[0], rng[1]) : [], prev, bill: brows() };
}
const costLo = (b) => b * S.set.pricePack, costHi = (b) => b * S.set.priceGo;
const money = (n) => S.set.cur + ' ' + nf0.format(Math.round(n));
function delta(cur, prev, invert) {
  if (!prev) return '<span class="flat">–</span>';
  const p = (cur - prev) / prev; const c = Math.abs(p) < 0.02 ? 'flat' : p > 0 ? 'up' : 'down';
  return `<span class="${invert ? (c === 'up' ? 'down' : c === 'down' ? 'up' : c) : c}">${p > 0 ? '▲' : p < 0 ? '▼' : '■'} ${nf1.format(Math.abs(p) * 100)}% vs. previous period</span>`;
}

function forecast(rows, span) {
  if (span.length < 6) return null;
  const d = daily(rows, span).map((x) => x.billed + x.non);
  const dow = span.map((s) => new Date(s + 'T00:00:00Z').getUTCDay());
  const mean = d.reduce((a, b) => a + b, 0) / d.length || 1;
  const fac = Array.from({ length: 7 }, (_, k) => { const v = d.filter((_, i) => dow[i] === k); return v.length ? Math.max(0.05, v.reduce((a, b) => a + b, 0) / v.length / mean) : 1; });
  const N = Math.min(21, d.length); const ys = d.slice(-N).map((v, i) => v / fac[dow[d.length - N + i]]);
  const xs = ys.map((_, i) => i); const mx = (N - 1) / 2, my = ys.reduce((a, b) => a + b, 0) / N;
  const b = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 0, a = my - b * mx;
  const sd = Math.sqrt(ys.reduce((s, y, i) => s + (y - (a + b * i)) ** 2, 0) / Math.max(1, N - 2));
  const last = span[span.length - 1]; const ym = last.slice(0, 7);
  const eom = new Date(Date.UTC(+last.slice(0, 4), +last.slice(5, 7), 0)).toISOString().slice(0, 10);
  const days = dateSpan(addDays(last, 1), eom).slice(0, 62);
  const proj = days.map((s, i) => Math.max(0, a + b * (N + i)) * fac[new Date(s + 'T00:00:00Z').getUTCDay()]);
  const mtd = rows.filter((r) => r.date.startsWith(ym)).reduce((s, r) => s + r.total, 0);
  const rest = proj.reduce((x, y) => x + y, 0);
  const band = 1.28 * sd * Math.sqrt(days.length) * (fac.reduce((x, y) => x + y, 0) / 7);
  return { ym, mtd, rest, total: mtd + rest, lo: mtd + Math.max(0, rest - band), hi: mtd + rest + band, days, proj, eom, slope: b };
}

function anomalies(rows, span) {
  if (span.length < 10) return [];
  const out = []; const series = new Map();
  for (const r of rows) { const k = r.agent + '\u0001' + r.env; let s = series.get(k); if (!s) series.set(k, (s = { agent: r.agent, env: r.env, v: new Map() })); s.v.set(r.date, (s.v.get(r.date) || 0) + r.total); }
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };
  for (const s of series.values()) {
    const vals = span.map((d) => s.v.get(d) || 0);
    const m = med(vals), mad = med(vals.map((v) => Math.abs(v - m)));
    const scale = Math.max(1.4826 * mad, 0.15 * m, 1);
    vals.forEach((v, i) => { const z = (v - m) / scale; if (z > 3.5 && v > m * 1.8 && v >= 100) out.push({ type: 'Outlier', agent: s.agent, env: s.env, date: span[i], value: v, base: m, excess: v - m, z }); });
    if (vals.length >= 20) {
      const rec = vals.slice(-5), old = vals.slice(-19, -5); const a = rec.reduce((x, y) => x + y, 0) / 5, b = old.reduce((x, y) => x + y, 0) / old.length;
      if (b > 0 && a > b * 1.8 && (a - b) * 5 > 300) out.push({ type: 'Trend break', agent: s.agent, env: s.env, date: span[span.length - 1], value: a, base: b, excess: (a - b) * 5, z: (a - b) / Math.max(b * 0.2, 1) });
    }
    const first = span.find((d) => s.v.has(d));
    if (first && first > span[3] && (s.v.get(first) || 0) > 0) { const tot = [...s.v.values()].reduce((x, y) => x + y, 0); if (tot > 800) out.push({ type: 'New consumer', agent: s.agent, env: s.env, date: first, value: tot, base: 0, excess: tot, z: 0 }); }
  }
  return out.sort((a, b) => b.excess - a.excess);
}

function insights(c) {
  const out = []; const T = sum(c.rows, 'total'); if (!T) return out; const B = sum(c.rows, 'billed');
  const ag = group(c.rows, 'agent'); const top3 = ag.slice(0, 3).reduce((a, g) => a + g.total, 0);
  out.push(['i', `The top 3 agents account for ${pct(top3, T)} of all credits (${ag.slice(0, 3).map((g) => esc(g.key)).join(', ')}).`]);
  const nonProd = c.rows.filter((r) => /sandbox|developer|test|trial/i.test(r.envType)); const npB = sum(nonProd, 'billed');
  if (npB > 0) out.push([npB / B > 0.05 ? 'w' : 'i', `${pct(npB, B)} of billed credits (${fmt(npB)}, ≈ ${money(costHi(npB))}) arise in sandbox/developer environments – review test agents.`]);
  const reason = c.rows.filter((r) => /reason|opus|o3|o4|gpt-5/i.test(r.model)); const rB = sum(reason, 'billed');
  if (rB > 0) out.push(['i', `Reasoning/premium models: ${pct(rB, B)} of billed credits ≈ ${fmtC(rB * S.set.tokPer)} billed tokens (assumption: 1 credit ≈ ${S.set.tokPer} tokens).`]);
  out.push([sum(c.rows, 'non') / T > 0.5 ? 'g' : 'i', `${pct(sum(c.rows, 'non'), T)} of activity is not billed (e.g. classic answers) – not a cost driver.`]);
  const we = c.rows.filter((r) => r.date && [0, 6].includes(new Date(r.date + 'T00:00:00Z').getUTCDay())); const weB = sum(we, 'billed');
  if (weB > 0) out.push([weB / B > 0.15 ? 'w' : 'i', `Weekend share of billed credits: ${pct(weB, B)} – a high value suggests autonomous agents running unchecked.`]);
  const kn = group(c.rows.filter((r) => r.knowledge !== '(none)'), 'knowledge')[0]; if (kn) out.push(['i', `Knowledge source with the highest consumption: “${esc(kn.key)}” (${fmt(kn.total)} credits).`]);
  const tl = group(c.rows.filter((r) => r.tool !== '(none)'), 'tool')[0]; if (tl) out.push(['i', `Most expensive tool: “${esc(tl.key)}” (${fmt(tl.total)} credits).`]);
  const un = c.rows.filter((r) => r.agent === '(unnamed)' || /^\(.*\)$/.test(r.agent)); if (un.length) out.push(['w', `${un.length} rows without an agent name (ID only) – check the assignment in the admin center.`]);
  return out;
}

// ---------- Visuals ----------
function niceMax(v) { const p = 10 ** Math.floor(Math.log10(v || 1)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }
function areaChart({ span, series, ma = true, h = 250, extra = null, stacked = true }) {
  const W = 780, m = { l: 54, r: 12, t: 10, b: 26 }, iw = W - m.l - m.r, ih = h - m.t - m.b, n = span.length;
  if (!n) return '<div class="empty">No daily data (summary report?).</div>';
  const tot = span.map((_, i) => series.reduce((a, s) => a + s.v[i], 0));
  const ex = extra ? extra.v : [];
  const max = niceMax(Math.max(1, ...tot, ...ex)); const N = n + (extra ? extra.v.length : 0);
  const x = (i) => m.l + (N <= 1 ? iw / 2 : (i * iw) / (N - 1)), y = (v) => m.t + ih - (v / max) * ih;
  let g = ''; for (let i = 0; i <= 4; i++) { const v = (max * i) / 4, yy = y(v); g += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end">${fmtC(v)}</text>`; }
  const stepL = Math.ceil(N / 9); let xl = ''; const all = extra ? span.concat(extra.dates) : span; all.forEach((d, i) => { if (i % stepL === 0) xl += `<text x="${x(i)}" y="${h - 8}" text-anchor="middle">${dd(d)}</text>`; });
  let base = new Array(n).fill(0), paths = '';
  series.forEach((s) => { const top = s.v.map((v, i) => base[i] + (stacked ? v : 0) + (stacked ? 0 : v)); const bot = stacked ? base : new Array(n).fill(0); paths += `<path d="M${top.map((v, i) => x(i) + ',' + y(v)).join('L')}L${bot.map((v, i) => [x(i), y(v)]).reverse().map((p) => p.join(',')).join('L')}Z" fill="${s.color}" fill-opacity=".72"/>`; if (stacked) base = top; });
  let line = ''; if (ma && n >= 7) { const mv = tot.map((_, i) => { const a = tot.slice(Math.max(0, i - 6), i + 1); return a.reduce((p, q) => p + q, 0) / a.length; }); line = `<path d="M${mv.map((v, i) => x(i) + ',' + y(v)).join('L')}" fill="none" stroke="var(--ink)" stroke-width="1.6" stroke-dasharray="4 3"/>`; }
  let fx = ''; if (extra) { const pts = [[n - 1, tot[n - 1]]].concat(extra.v.map((v, i) => [n + i, v])); fx = `<path d="M${pts.map((p) => x(p[0]) + ',' + y(p[1])).join('L')}" fill="none" stroke="var(--amber)" stroke-width="2" stroke-dasharray="5 4"/>`;
    if (extra.hi) fx += `<path d="M${extra.hi.map((v, i) => x(n + i) + ',' + y(v)).join('L')}L${[...extra.lo].reverse().map((v, i) => x(n + extra.lo.length - 1 - i) + ',' + y(v)).join('L')}Z" fill="var(--amber)" fill-opacity=".15"/>`; }
  const w = iw / Math.max(1, N - 1); let hv = ''; span.forEach((d, i) => { hv += `<rect x="${x(i) - w / 2}" y="${m.t}" width="${w}" height="${ih}" fill="transparent"><title>${dFull(d)} (${WD[new Date(d + 'T00:00:00Z').getUTCDay()]})\n${series.map((s) => s.name + ': ' + nf0.format(Math.round(s.v[i]))).join('\n')}\nTotal: ${nf0.format(Math.round(tot[i]))}</title></rect>`; });
  return `<svg viewBox="0 0 ${W} ${h}" width="100%" role="img">${g}${xl}${paths}${line}${fx}${hv}</svg>
  <div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}${ma && n >= 7 ? '<span>┄ 7-day average</span>' : ''}${extra ? '<span style="color:var(--amber)">┄ Forecast (±80%)</span>' : ''}</div>`;
}
function bars(items, { max, stacked = true, limit = 12, click = '' } = {}) {
  const list = items.slice(0, limit); const mx = max || Math.max(1, ...list.map((i) => i.total));
  return `<div class="bars">${list.map((i) => `<div class="bar" ${click ? `data-act="${click}" data-v="${esc(i.key)}" style="cursor:pointer"` : ''} title="${esc(i.key)}\nBilled ${fmt(i.billed)} · Non-billed ${fmt(i.non)}">
    <span class="lab">${esc(i.key)}</span><span class="tr">${stacked ? `<i style="width:${(i.billed / mx) * 100}%;background:${COL.billed}"></i><i style="width:${(i.non / mx) * 100}%;background:${COL.non}"></i>` : `<i style="width:${(i.total / mx) * 100}%;background:${COL.billed}"></i>`}</span><span class="val">${fmtC(i.total)}</span></div>`).join('')}${items.length > limit ? `<small>+ ${items.length - limit} more</small>` : ''}</div>
    ${stacked ? `<div class="legend"><span><i style="background:${COL.billed}"></i>Billed</span><span><i style="background:${COL.non}"></i>Non-billed</span></div>` : ''}`;
}
function spark(vals) { const mx = Math.max(1, ...vals); const w = 90, h = 22; return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="var(--accent)" stroke-width="1.5" points="${vals.map((v, i) => `${(i * w) / Math.max(1, vals.length - 1)},${h - 2 - (v / mx) * (h - 4)}`).join(' ')}"/></svg>`; }
function treemap(items) {
  const rest = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value).slice(0, 28); if (!rest.length) return '';
  const W = 100, H = 100, tot = rest.reduce((a, i) => a + i.value, 0); rest.forEach((i) => (i.area = (i.value / tot) * W * H));
  const worst = (row, s) => { const A = row.reduce((a, i) => a + i.area, 0), mx = Math.max(...row.map((i) => i.area)), mn = Math.min(...row.map((i) => i.area)); return Math.max((s * s * mx) / (A * A), (A * A) / (s * s * mn)); };
  const out = []; let r = { x: 0, y: 0, w: W, h: H }; let q = rest.slice();
  while (q.length) { const s = Math.min(r.w, r.h); let row = [q[0]], k = 1; while (k < q.length && worst(row.concat(q[k]), s) <= worst(row, s)) row.push(q[k++]);
    const A = row.reduce((a, i) => a + i.area, 0);
    if (r.w >= r.h) { const cw = A / r.h; let y = r.y; row.forEach((i) => { const h = i.area / cw; out.push({ ...i, x: r.x, y, w: cw, h }); y += h; }); r = { x: r.x + cw, y: r.y, w: r.w - cw, h: r.h }; }
    else { const rh = A / r.w; let x = r.x; row.forEach((i) => { const w = i.area / rh; out.push({ ...i, x, y: r.y, w, h: rh }); x += w; }); r = { x: r.x, y: r.y + rh, w: r.w, h: r.h - rh }; }
    q = q.slice(row.length); }
  return `<div class="tm">${out.map((i) => `<div style="left:${i.x}%;top:${i.y}%;width:${i.w}%;height:${i.h}%;background:${i.color}" title="${esc(i.label)}: ${fmt(i.value)}"><b>${esc(i.label)}</b>${fmtC(i.value)}</div>`).join('')}</div>`;
}
function heat(rowKeys, colKeys, get, { colLabel = (c) => c, rowNorm = true, total = false } = {}) {
  const M = rowKeys.map((r) => colKeys.map((c) => get(r, c))); const gmax = Math.max(1, ...M.flat());
  return `<div class="scroll"><table class="heat"><thead><tr><th></th>${colKeys.map((c) => `<th>${esc(colLabel(c))}</th>`).join('')}${total ? '<th class="n">Σ</th>' : ''}</tr></thead><tbody>${rowKeys.map((r, i) => { const mx = rowNorm ? Math.max(1, ...M[i]) : gmax; return `<tr><td style="text-align:left;white-space:nowrap">${esc(r)}</td>${M[i].map((v) => `<td title="${nf0.format(Math.round(v))}" style="background:color-mix(in srgb,var(--accent) ${Math.round((v / mx) * 85)}%,transparent)">${v ? fmtC(v) : ''}</td>`).join('')}${total ? `<td class="n">${fmtC(M[i].reduce((a, b) => a + b, 0))}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>`;
}
const card = (title, body, extra = '') => `<section class="card"><header><h3>${title}</h3>${extra}</header>${body}</section>`;
const kpi = (l, v, d = '') => `<div class="card kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div>`;
const empty = () => `<div class="card empty"><h2>No data yet</h2><p>Load the <b>FeatureDetailsPerResource</b> and <b>BillingDetailsPerEnvironment</b> reports live via the Power Platform API,<br>import CSV/JSON(.gz) files, or start with demo data.</p><p><button class="primary" data-act="open-data">Load data</button> <button data-act="demo">Demo data</button></p></div>`;

// ---------- Views ----------
function vOverview(c) {
  const T = sum(c.rows, 'total'), B = sum(c.rows, 'billed'), N = sum(c.rows, 'non'), PT = sum(c.prev, 'total'), PB = sum(c.prev, 'billed');
  const bcap = sum(c.bill, 'cap'), bpg = sum(c.bill, 'paygo'); const hasBill = c.bill.length > 0;
  const costTxt = hasBill ? money(bcap * S.set.pricePack + bpg * S.set.priceGo) : `${money(costLo(B))} – ${money(costHi(B))}`;
  const fc = forecast(c.rows, c.span); const act = new Set(c.rows.filter((r) => r.total > 0).map((r) => r.agent)).size;
  const days = c.span.length || 1; const prem = sum(c.rows.filter((r) => /premium/i.test(r.feature)), 'billed');
  const ser = [{ name: 'Billed', color: COL.billed, v: daily(c.rows, c.span).map((x) => x.billed) }, { name: 'Non-billed', color: COL.non, v: daily(c.rows, c.span).map((x) => x.non) }];
  const ag = group(c.rows, 'agent'); const top = ag.slice(0, 12).map((g) => g.key);
  const hspan = c.span.slice(-28); const hm = new Map(); for (const r of c.rows) if (top.includes(r.agent)) hm.set(r.agent + '|' + r.date, (hm.get(r.agent + '|' + r.date) || 0) + r.total);
  const tmItems = group(c.rows, (r) => r.product + ' › ' + r.feature).map((g) => ({ label: g.key, value: g.total, color: hue(g.key.split(' › ')[0] + g.key.length) }));
  return `<div class="kpis">
    ${kpi('Total credits', fmt(T), delta(T, PT, true))}
    ${kpi('Billed', fmt(B), `${pct(B, T)} · ${delta(B, PB, true)}`)}
    ${kpi('Non-billed', fmt(N), pct(N, T) + ' of activity')}
    ${kpi('Avg. credits / day', fmt(T / days), `${days} days in range`)}
    ${kpi('Cost ' + (hasBill ? '(billing report)' : '(estimate)'), costTxt, hasBill ? `Pack ${fmtC(bcap)} · PayGo ${fmtC(bpg)} credits` : 'Pack price to pay-as-you-go price')}
    ${kpi('Token equivalent (premium tools)', fmtC(prem * S.set.tokPer), `Billed ${fmtC(prem)} credits × ${S.set.tokPer}`)}
    ${kpi('Active agents', act, `${new Set(c.rows.map((r) => r.env)).size} environments`)}
    ${fc ? kpi('Forecast ' + fc.ym, fmtC(fc.total), `Range ${fmtC(fc.lo)} – ${fmtC(fc.hi)}${S.set.budget ? ' · Budget ' + fmtC(S.set.budget) : ''}`) : kpi('Forecast', '–', 'too few days')}
  </div>
  <div class="grid g2">
    ${card('Daily trend', areaChart({ span: c.span, series: ser }))}
    ${card('Top agents', bars(ag, { limit: 12, click: 'agent' }), '<small>Click for details</small>')}
  </div>
  <div class="grid g2">
    ${card('Agent × day (last 28 days, normalized per row)', heat(top, hspan, (r, d) => hm.get(r + '|' + d) || 0, { colLabel: (d) => d.slice(8) }))}
    ${card('Product › feature (treemap)', treemap(tmItems))}
  </div>
  <div class="grid g3">
    ${card('Features', bars(group(c.rows, 'feature')))}
    ${card('Environments', bars(group(c.rows, 'env')))}
    ${card('LLM models', bars(group(c.rows, 'model')))}
  </div>`;
}

function vAgents(c) {
  const sk = S.sort.agents; const spanL = c.span.slice(-30);
  const prevM = new Map(group(c.prev, 'agent').map((g) => [g.key, g.total]));
  const rows = group(c.rows, 'agent').map((g) => {
    const rs = c.rows.filter((r) => r.agent === g.key); const first = rs[0];
    return { ...g, env: [...new Set(rs.map((r) => r.env))].join(', '), product: first.product, harness: first.harness, prev: prevM.get(g.key) || 0, cost: costHi(g.billed), top: group(rs, 'feature')[0]?.key || '', sp: daily(rs, spanL).map((x) => x.billed + x.non) };
  });
  rows.sort((a, b) => (typeof a[sk.k] === 'string' ? a[sk.k].localeCompare(b[sk.k]) : a[sk.k] - b[sk.k]) * sk.d);
  const T = sum(c.rows, 'total'); const th = (k, l, n) => `<th class="${n ? 'n' : ''}" data-act="sort" data-t="agents" data-k="${k}">${l}${sk.k === k ? (sk.d > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  return card(`Agents (${rows.length})`, `<div class="scroll"><table><thead><tr>${th('key', 'Agent')}${th('env', 'Environment')}${th('product', 'Product')}${th('harness', 'Harness')}${th('total', 'Credits', 1)}${th('billed', 'Billed', 1)}${th('non', 'Non-billed', 1)}<th class="n">Share</th>${th('prev', 'Prev. period', 1)}<th>Δ</th>${th('cost', 'Cost ≤', 1)}${th('top', 'Top feature')}<th>30-day trend</th></tr></thead><tbody>
  ${rows.map((r) => `<tr class="click" data-act="agent" data-v="${esc(r.key)}"><td><b>${esc(r.key)}</b></td><td>${esc(r.env)}</td><td>${esc(r.product)}</td><td>${esc(r.harness)}</td><td class="n">${fmt(r.total)}</td><td class="n">${fmt(r.billed)}</td><td class="n">${fmt(r.non)}</td><td class="n">${pct(r.total, T)}</td><td class="n">${r.prev ? fmt(r.prev) : '–'}</td><td>${r.prev ? delta(r.total, r.prev, true).replace(' vs. previous period', '') : '<span class="pill">new</span>'}</td><td class="n">${money(r.cost)}</td><td>${esc(r.top)}</td><td>${spark(r.sp)}</td></tr>`).join('')}
  </tbody></table></div>`, '<small>Cost ≤ = billed × pay-as-you-go price (upper bound)</small>');
}

function agentDrawer(name) {
  const c = ctx(); const rs = c.rows.filter((r) => r.agent === name); if (!rs.length) return;
  const T = sum(rs, 'total'), B = sum(rs, 'billed'); const d = daily(rs, c.span);
  const dims = ['feature', 'channel', 'model', 'knowledge', 'tool', 'scenario', 'env'];
  const el = $('#drawer'); el.hidden = false;
  el.innerHTML = `<div><button class="close" data-act="close-drawer">Close ✕</button><h2 style="font-size:20px">${esc(name)}</h2><small>${esc([...new Set(rs.map((r) => r.env))].join(', '))} · ${esc(rs[0].product)} · ${esc(rs[0].harness)} · ID ${esc(rs[0].resId)}</small></div>
  <div class="kpis">${kpi('Credits', fmt(T))}${kpi('Billed', fmt(B), pct(B, T))}${kpi('Cost ≤', money(costHi(B)))}${kpi('Active days', new Set(rs.map((r) => r.date)).size)}</div>
  ${card('Daily trend', areaChart({ span: c.span, series: [{ name: 'Billed', color: COL.billed, v: d.map((x) => x.billed) }, { name: 'Non-billed', color: COL.non, v: d.map((x) => x.non) }], h: 200 }))}
  ${dims.map((k) => card(DIMS[k], bars(group(rs, k), { limit: 8 }))).join('')}`;
}

function vFeatures(c) {
  const dims = ['product', 'harness', 'scenario', 'feature', 'channel', 'model', 'knowledge', 'tool', 'platform', 'resType', 'envType'];
  const fe = group(c.rows, 'feature').slice(0, 14).map((g) => g.key), mo = group(c.rows, 'model').slice(0, 10).map((g) => g.key);
  const fm = new Map(); for (const r of c.rows) fm.set(r.feature + '|' + r.model, (fm.get(r.feature + '|' + r.model) || 0) + r.total);
  const ch = group(c.rows, 'channel').slice(0, 10).map((g) => g.key); const cm = new Map(); for (const r of c.rows) cm.set(r.feature + '|' + r.channel, (cm.get(r.feature + '|' + r.channel) || 0) + r.total);
  const mod = group(c.rows, 'model');
  return `<div class="grid g3">${dims.map((k) => card(DIMS[k], bars(group(c.rows, k), { limit: 10 }))).join('')}</div>
  <div class="grid g2">${card('Feature × LLM model', heat(fe, mo, (r, k) => fm.get(r + '|' + k) || 0, { rowNorm: false, total: true }))}${card('Feature × channel', heat(fe, ch, (r, k) => cm.get(r + '|' + k) || 0, { rowNorm: false, total: true }))}</div>
  ${card('Model costs', `<div class="scroll"><table><thead><tr><th>Model</th><th class="n">Credits</th><th class="n">Billed</th><th class="n">Share of billed</th><th class="n">Token equiv.</th><th class="n">Cost (pack…PayGo)</th></tr></thead><tbody>${mod.map((g) => `<tr><td>${esc(g.key)}</td><td class="n">${fmt(g.total)}</td><td class="n">${fmt(g.billed)}</td><td class="n">${pct(g.billed, sum(c.rows, 'billed'))}</td><td class="n">${fmtC(g.billed * S.set.tokPer)}</td><td class="n">${money(costLo(g.billed))} – ${money(costHi(g.billed))}</td></tr>`).join('')}</tbody></table></div>`)}`;
}

function vEnvs(c) {
  const envs = [...new Set([...c.rows.map((r) => r.env), ...c.bill.map((r) => r.env)])];
  const lastM = c.bill.filter((r) => r.date).map((r) => r.date.slice(0, 7)).sort().pop();
  const rows = envs.map((e) => {
    const f = c.rows.filter((r) => r.env === e), b = c.bill.filter((r) => r.env === e); const bm = b.filter((r) => !lastM || !r.date || r.date.startsWith(lastM));
    const ent = new Map(); for (const r of b) ent.set(r.entitlement, Math.max(ent.get(r.entitlement) || 0, r.allocated));
    const alloc = [...ent.values()].reduce((x, y) => x + y, 0); const capM = sum(bm, 'cap');
    return { e, type: f[0]?.envType || b[0]?.envType || '', feat: sum(f, 'total'), billed: sum(f, 'billed'), cap: sum(b, 'cap'), pg: sum(b, 'paygo'), alloc, capM, util: alloc ? capM / alloc : 0, pol: [...new Set(b.map((r) => r.policy).filter((p) => p !== '(none)'))], ent: [...ent.keys()] };
  }).sort((a, b) => b.feat - a.feat);
  const dayCap = c.span.map((d) => c.bill.filter((r) => r.date === d)); const sp = c.span;
  const ser = [{ name: 'Capacity pack', color: COL.billed, v: dayCap.map((a) => sum(a, 'cap')) }, { name: 'Pay-as-you-go', color: 'var(--warn)', v: dayCap.map((a) => sum(a, 'paygo')) }];
  const pgT = sum(c.bill, 'paygo'), capT = sum(c.bill, 'cap');
  const note = c.bill.length ? '' : '<div class="hint">No <b>BillingDetailsPerEnvironment</b> report loaded – capacity, pay-as-you-go and utilization are available after importing it.</div>';
  return `${note}<div class="kpis">${kpi('Capacity pack consumed', fmt(capT), money(capT * S.set.pricePack))}${kpi('Pay-as-you-go', fmt(pgT), `≈ ${money(pgT * S.set.priceGo)} · ${pct(pgT, capT + pgT)} of consumption`)}${kpi('Environments', envs.length)}${kpi('Billing policies', new Set(c.bill.map((r) => r.policy).filter((p) => p !== '(none)')).size)}</div>
  ${card('Consumption per environment', `<div class="scroll"><table><thead><tr><th>Environment</th><th>Type</th><th class="n">Feature report Σ</th><th class="n">of which billed</th><th class="n">Pack consumed</th><th class="n">Pay-as-you-go</th><th class="n">Billed ↔ billing delta</th><th class="n">Allocated</th><th>Utilization${lastM ? ' ' + lastM : ''}</th><th>Policy</th></tr></thead><tbody>${rows.map((r) => { const dv = r.billed - (r.cap + r.pg); return `<tr><td><b>${esc(r.e)}</b></td><td>${esc(r.type)}</td><td class="n">${fmt(r.feat)}</td><td class="n">${fmt(r.billed)}</td><td class="n">${fmt(r.cap)}</td><td class="n">${r.pg ? `<span class="pill w">${fmt(r.pg)}</span>` : '0'}</td><td class="n">${c.bill.length ? (Math.abs(dv) / Math.max(1, r.billed) < 0.02 ? '<span class="pill g">≈ 0</span>' : fmt(dv)) : '–'}</td><td class="n">${r.alloc ? fmt(r.alloc) : '–'}</td><td>${r.alloc ? `<div class="meter" title="${nf1.format(r.util * 100)}%"><i style="width:${Math.min(100, r.util * 100)}%;background:${r.util > 0.9 ? 'var(--warn)' : r.util > 0.7 ? 'var(--amber)' : 'var(--ok)'}"></i></div> ${nf0.format(r.util * 100)}%` : '–'}</td><td>${esc(r.pol.join(', ') || '–')}</td></tr>`; }).join('')}</tbody></table></div><p class="note">According to Microsoft the two reports use different date/processing bases and don't necessarily reconcile; small deviations are normal. “Allocated” = largest AllocatedCapacityPackCredits per entitlement (assumption).</p>`)}
  <div class="grid g2">${card('Capacity vs. pay-as-you-go (daily)', c.bill.length ? areaChart({ span: sp, series: ser, ma: false }) : '<div class="empty">–</div>')}
  ${card('Entitlements & policies', `<div class="scroll"><table><thead><tr><th>Entitlement</th><th>Policy</th><th>Environment</th><th class="n">Pack</th><th class="n">PayGo</th></tr></thead><tbody>${group2(c.bill).map((g) => `<tr><td>${esc(g.ent)}</td><td>${esc(g.pol)}</td><td>${esc(g.env)}</td><td class="n">${fmt(g.cap)}</td><td class="n">${fmt(g.pg)}</td></tr>`).join('')}</tbody></table></div>`)}</div>`;
}
function group2(b) { const m = new Map(); for (const r of b) { const k = r.entitlement + '|' + r.policy + '|' + r.env; const g = m.get(k) || { ent: r.entitlement, pol: r.policy, env: r.env, cap: 0, pg: 0 }; g.cap += r.cap; g.pg += r.paygo; m.set(k, g); } return [...m.values()].sort((a, b) => b.cap + b.pg - a.cap - a.pg); }

function vInsights(c) {
  const an = anomalies(c.rows, c.span); const fc = forecast(c.rows, c.span); const ins = insights(c);
  const d = daily(c.rows, c.span); const ser = [{ name: 'Billed', color: COL.billed, v: d.map((x) => x.billed) }, { name: 'Non-billed', color: COL.non, v: d.map((x) => x.non) }];
  let fcHtml = '<div class="empty">Too few daily data points for a forecast.</div>', bud = '';
  if (fc) {
    const n = fc.proj.length; const spread = (fc.hi - fc.lo) / 2 / Math.max(1, n);
    const ex = { dates: fc.days, v: fc.proj, hi: fc.proj.map((v, i) => v + spread * Math.sqrt(i + 1) * 0.6), lo: fc.proj.map((v, i) => Math.max(0, v - spread * Math.sqrt(i + 1) * 0.6)) };
    fcHtml = areaChart({ span: c.span, series: ser, extra: ex, ma: false });
    if (S.set.budget > 0) { const p = fc.total / S.set.budget; bud = `<div class="kpis">${kpi('Budget ' + fc.ym, fmt(S.set.budget), 'Credits (settings)')}${kpi('Month to date', fmt(fc.mtd), pct(fc.mtd, S.set.budget))}${kpi('Forecast end of month', fmt(fc.total), `<span class="${p > 1 ? 'up' : 'down'}">${nf0.format(p * 100)}% of budget</span>`)}${kpi('Budget lasts until', p <= 1 ? 'End of month' : dFull(burnDay(fc, S.set.budget)), p <= 1 ? 'on track' : 'budget exhausted')}</div>`; }
    else bud = '<p class="note">Tip: set a monthly budget (credits) under “Settings” to see overruns.</p>';
    bud = `<div class="kpis">${kpi('Month to date', fmt(fc.mtd))}${kpi('Remaining forecast', fmt(fc.rest))}${kpi('End of ' + fc.ym, fmt(fc.total), `Range ${fmtC(fc.lo)} – ${fmtC(fc.hi)}`)}${kpi('Trend', (fc.slope >= 0 ? '+' : '') + nf0.format(fc.slope * 7) + ' / week', 'credits per day, linear')}</div>` + bud;
  }
  return `<div class="grid g2">${card('Insights', `<div class="bars" style="gap:8px">${ins.map(([t, s]) => `<div><span class="pill ${t === 'w' ? 'w' : t === 'g' ? 'g' : ''}">${t === 'w' ? 'Attention' : t === 'g' ? 'Good' : 'Info'}</span> ${s}</div>`).join('') || '<small>No data</small>'}</div>`)}
  ${card(`Anomalies (${an.length})`, `<div class="scroll" style="max-height:340px"><table><thead><tr><th>Type</th><th>Agent</th><th>Environment</th><th>Date</th><th class="n">Value</th><th class="n">Normal</th><th class="n">Excess</th></tr></thead><tbody>${an.slice(0, 60).map((a) => `<tr class="click" data-act="agent" data-v="${esc(a.agent)}"><td><span class="pill ${a.type === 'Outlier' ? 'w' : ''}">${a.type}</span></td><td>${esc(a.agent)}</td><td>${esc(a.env)}</td><td>${dFull(a.date)}</td><td class="n">${fmt(a.value)}</td><td class="n">${fmt(a.base)}</td><td class="n">${fmt(a.excess)} · ≈ ${money(costHi(a.excess))}</td></tr>`).join('') || '<tr><td colspan="7"><small>No anomalies (robust z-score analysis per agent, at least 10 days required).</small></td></tr>'}</tbody></table></div>`)}</div>
  ${card('Forecast to end of month', bud + fcHtml)}`;
}
function burnDay(fc, budget) { let acc = fc.mtd; for (let i = 0; i < fc.days.length; i++) { acc += fc.proj[i]; if (acc > budget) return fc.days[i]; } return fc.eom; }

function pivotData(c) {
  const { row, col, m } = S.pivot; const val = (r) => (m === 'cost' ? costHi(r.billed) : m === 'count' ? 1 : r[m]);
  const rm = new Map(), cm = new Map(), cell = new Map();
  for (const r of c.rows) { const a = dimVal(r, row), b = col ? dimVal(r, col) : 'Σ', v = val(r); rm.set(a, (rm.get(a) || 0) + v); cm.set(b, (cm.get(b) || 0) + v); const k = a + '\u0001' + b; cell.set(k, (cell.get(k) || 0) + v); }
  const byTime = (k) => ['date', 'month'].includes(k); const so = (mp, k) => [...mp.keys()].sort((x, y) => (byTime(k) || k === 'weekday' ? x.localeCompare(y) : mp.get(y) - mp.get(x)));
  return { rows: so(rm, row), cols: so(cm, col || '').slice(0, 40), rm, cm, cell };
}
function vExplorer(c) {
  const opts = (sel, none) => (none ? '<option value="">– none –</option>' : '') + Object.entries(DIMS).map(([k, l]) => `<option value="${k}" ${sel === k ? 'selected' : ''}>${l}</option>`).join('');
  const P = pivotData(c); S.pivotCache = P; const mx = Math.max(1, ...P.cell.values());
  const q = S.rawQ.toLowerCase(); const sk = S.sort.raw;
  let raw = c.rows.filter((r) => !q || [r.agent, r.env, r.feature, r.channel, r.model, r.knowledge, r.tool, r.product, r.scenario].some((x) => x.toLowerCase().includes(q)));
  raw = raw.slice().sort((a, b) => (typeof a[sk.k] === 'string' ? a[sk.k].localeCompare(b[sk.k]) : a[sk.k] - b[sk.k]) * sk.d);
  const th = (k, l, n) => `<th class="${n ? 'n' : ''}" data-act="sort" data-t="raw" data-k="${k}">${l}${sk.k === k ? (sk.d > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  const fm = S.pivot.m === 'cost' ? (v) => money(v) : fmt;
  return `${card('Pivot', `<div class="row" style="margin-bottom:10px"><label>Rows<select data-pv="row">${opts(S.pivot.row)}</select></label><label>Columns<select data-pv="col">${opts(S.pivot.col, true)}</select></label><label>Measure<select data-pv="m">${[['total', 'Total credits'], ['billed', 'Billed'], ['non', 'Non-billed'], ['cost', 'Cost ≤ (billed × PayGo)'], ['count', 'Row count']].map(([k, l]) => `<option value="${k}" ${S.pivot.m === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label><button data-act="csv-pivot">Pivot as CSV</button></div>
  <div class="scroll"><table class="heat"><thead><tr><th>${DIMS[S.pivot.row]}</th>${P.cols.map((k) => `<th>${esc(k)}</th>`).join('')}<th class="n">Σ</th></tr></thead><tbody>${P.rows.slice(0, 200).map((r) => `<tr><td style="text-align:left;white-space:nowrap">${esc(r)}</td>${P.cols.map((k) => { const v = P.cell.get(r + '\u0001' + k) || 0; return `<td style="background:color-mix(in srgb,var(--accent) ${Math.round(Math.sqrt(v / mx) * 80)}%,transparent)">${v ? fmtC(v) : ''}</td>`; }).join('')}<td class="n"><b>${fm(P.rm.get(r))}</b></td></tr>`).join('')}</tbody></table></div>`)}
  ${card(`Raw data (${fmt(raw.length)} rows, first 300)`, `<div class="row" style="margin-bottom:8px"><label>Search<input data-q placeholder="Agent, feature, model …" value="${esc(S.rawQ)}"></label><button data-act="csv-raw">Filtered rows as CSV</button></div><div class="scroll"><table><thead><tr>${th('date', 'Date')}${th('env', 'Environment')}${th('agent', 'Agent')}${th('product', 'Product')}${th('harness', 'Harness')}${th('scenario', 'Scenario')}${th('feature', 'Feature')}${th('channel', 'Channel')}${th('knowledge', 'Knowledge source')}${th('tool', 'Tool')}${th('model', 'Model')}${th('billed', 'Billed', 1)}${th('non', 'Non-billed', 1)}</tr></thead><tbody>${raw.slice(0, 300).map((r) => `<tr><td>${r.date || '–'}</td><td>${esc(r.env)}</td><td>${esc(r.agent)}</td><td>${esc(r.product)}</td><td>${esc(r.harness)}</td><td>${esc(r.scenario)}</td><td>${esc(r.feature)}</td><td>${esc(r.channel)}</td><td>${esc(r.knowledge)}</td><td>${esc(r.tool)}</td><td>${esc(r.model)}</td><td class="n">${nf2.format(r.billed)}</td><td class="n">${nf2.format(r.non)}</td></tr>`).join('')}</tbody></table></div>`)}`;
}

function vSettings() {
  const f = (k, l, step = '0.001') => `<label>${l}<input type="number" step="${step}" data-set="${k}" value="${S.set[k]}"></label>`;
  return card('Settings', `<div class="row">${f('priceGo', 'Price per credit, pay-as-you-go')}${f('pricePack', 'Price per credit, capacity pack')}<label>Currency<input data-set="cur" value="${esc(S.set.cur)}" size="4"></label>${f('budget', 'Monthly budget (credits)', '1000')}${f('tokPer', 'Tokens per credit (reasoning)', '1')}</div>
  <p class="note">Defaults are list prices (pay-as-you-go 0.01 $/credit; pack of 25,000 credits ≈ 200 $ → 0.008 $/credit) – replace them with your contract prices. Reasoning models: 10 credits per 1,000 billed tokens ⇒ 1 credit ≈ 100 tokens (per Microsoft Learn, approximation only).</p>
  <div class="row"><button data-act="clear" class="ghost">Delete data stored in this browser</button></div>`);
}

// ---------- Rendering ----------
function renderTabs() { $('#tabs').innerHTML = TABS.map(([k, l]) => `<button class="${S.tab === k ? 'on' : ''}" data-act="tab" data-v="${k}">${l}</button>`).join(''); }
function renderFilters() {
  const rng = allDates(S.feat); const opt = (k) => { const vals = [...new Set(S.feat.map((r) => r[k]))].sort((a, b) => a.localeCompare(b)); return '<option value="">all</option>' + vals.map((v) => `<option ${S.f[k] === v ? 'selected' : ''} value="${esc(v)}">${esc(v)}</option>`).join(''); };
  $('#filters').innerHTML = S.feat.length || S.bill.length ? `<label>From<input type="date" data-f="from" value="${S.f.from}" ${rng ? `min="${rng[0]}" max="${rng[1]}"` : ''}></label><label>To<input type="date" data-f="to" value="${S.f.to}" ${rng ? `min="${rng[0]}" max="${rng[1]}"` : ''}></label>
  <label>Range<select data-quick><option value="">–</option><option value="7">last 7 days</option><option value="14">last 14 days</option><option value="30">last 30 days</option><option value="all">all</option></select></label>
  ${FILTERS.map(([k, l]) => `<label>${l}<select data-f="${k}">${opt(k)}</select></label>`).join('')}<button data-act="reset">Reset</button>` : '';
  const n = S.feat.length, b = S.bill.length; const r = allDates(S.feat);
  $('#srcInfo').textContent = n || b ? `${S.demo ? 'DEMO · ' : ''}${fmt(n)} feature rows · ${fmt(b)} billing rows${r ? ` · ${dFull(r[0])} – ${dFull(r[1])}` : ''}` : 'No data loaded';
}
function render() {
  const el = $('#view');
  if (!S.feat.length && !S.bill.length && S.tab !== 'settings') { el.innerHTML = empty(); return; }
  const c = ctx(); const hasD = c.span.length > 0;
  const needFeat = !S.feat.length && !['envs', 'settings'].includes(S.tab);
  if (needFeat) { el.innerHTML = `<div class="card empty"><h2>Feature report missing</h2><p>This view requires <b>FeatureDetailsPerResource</b>.</p><button class="primary" data-act="open-data">Load data</button></div>`; return; }
  const noD = !hasD && S.feat.length && ['overview', 'insights'].includes(S.tab) ? '<div class="hint">The loaded data is “Summary” (no dates). For trends, forecast and anomalies please use <b>Daily</b> granularity.</div>' : '';
  const v = { overview: vOverview, agents: vAgents, features: vFeatures, envs: vEnvs, insights: vInsights, explorer: vExplorer, settings: vSettings }[S.tab];
  el.innerHTML = noD + v(c);
}
const refresh = () => { renderTabs(); renderFilters(); render(); };

// ---------- Export ----------
function download(name, text, mime = 'text/csv') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: mime + ';charset=utf-8' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function csvRaw() { const c = ctx(); const h = ['ConsumptionDate', 'EnvironmentName', 'EnvironmentType', 'ResourceID', 'ResourceName', 'Product', 'HarnessType', 'ScenarioName', 'Feature', 'Channel', 'KnowledgeSources', 'ToolUsed', 'LLMModel', 'BilledCredits', 'NonBilledCredits']; const k = ['date', 'env', 'envType', 'resId', 'agent', 'product', 'harness', 'scenario', 'feature', 'channel', 'knowledge', 'tool', 'model', 'billed', 'non']; download('copilot-credits-filtered.csv', [h.join(',')].concat(c.rows.map((r) => k.map((x) => csvCell(r[x])).join(','))).join('\n')); }
function csvPivot() { const P = S.pivotCache || pivotData(ctx()); download('copilot-credits-pivot.csv', [[DIMS[S.pivot.row]].concat(P.cols, ['Total']).map(csvCell).join(',')].concat(P.rows.map((r) => [r].concat(P.cols.map((k) => Math.round((P.cell.get(r + '\u0001' + k) || 0) * 100) / 100), [Math.round(P.rm.get(r) * 100) / 100]).map(csvCell).join(','))).join('\n')); }

// ---------- Loading data ----------
function ingest(rows, label) {
  const feat = rows.filter(isFeatureRow).map(normFeature), bill = rows.filter(isBillingRow).map(normBilling);
  if (!feat.length && !bill.length) return false;
  if (S.demo) { S.feat = []; S.bill = []; S.demo = false; S.src = ''; }
  S.feat = mergeRows(S.feat, feat); S.bill = mergeRows(S.bill, bill); S.src += (S.src ? ', ' : '') + label;
  return { feat: feat.length, bill: bill.length };
}
async function importFiles(files) {
  let nf = 0, nb = 0;
  for (const f of files) { try { const r = ingest(await readFileRows(f), f.name); if (r) { nf += r.feat; nb += r.bill; } else toast(`${f.name}: no Copilot Credit report recognized`); } catch (e) { toast(`${f.name}: ${e.message}`); } }
  if (nf || nb) { quick('all'); await save(); toast(`Imported ${fmt(nf)} feature and ${fmt(nb)} billing rows`); closeModal(); }
  refresh();
}
function quick(v) { const r = allDates(S.feat.length ? S.feat : S.bill); if (!r) return; if (v === 'all') { S.f.from = ''; S.f.to = ''; } else { S.f.to = r[1]; S.f.from = addDays(r[1], -(+v - 1)); if (S.f.from < r[0]) S.f.from = r[0]; } }
function loadDemo() { const d = buildDemo(90); S.feat = d.feature.map(normFeature); S.bill = d.billing.map(normBilling); S.demo = true; S.src = 'Demo'; S.f = { from: '', to: '', env: '', product: '', harness: '', agent: '', feature: '', channel: '', model: '' }; quick('30'); save(); refresh(); toast('Demo data (90 days) loaded – synthetic, not real figures'); }

// ---------- Load-data dialog ----------
function closeModal() { $('#dataDialog').hidden = true; }
async function openData() {
  const end = addDays(new Date().toISOString().slice(0, 10), -1), start = addDays(end, -29);
  const m = $('#dataDialog'); m.hidden = false;
  m.innerHTML = `<div class="box"><div><button class="close" data-act="close-modal">Close ✕</button><h2 style="font-size:18px">Load data</h2></div>
  <div class="card"><h3>1 · Live from the Power Platform API</h3><p class="note" id="liveStatus">Checking local server …</p>
   <div class="row"><label>Tenant ID (optional)<input id="lvTenant" size="38" placeholder="Directory ID"></label><label>From<input type="date" id="lvStart" value="${start}"></label><label>To<input type="date" id="lvEnd" value="${end}"></label><label>Granularity<select id="lvGran"><option>Daily</option><option>Summary</option></select></label></div>
   <div class="row" style="margin-top:8px"><label style="flex-direction:row;gap:6px;align-items:center"><input type="checkbox" id="lvR1" checked> FeatureDetailsPerResource</label><label style="flex-direction:row;gap:6px;align-items:center"><input type="checkbox" id="lvR2" checked> BillingDetailsPerEnvironment</label><button class="primary" data-act="live" id="lvGo">Fetch reports</button><button data-act="history">Load history from server</button></div>
   <pre class="log" id="lvLog" hidden></pre>
   <p class="note">Prerequisite: Global / Power Platform / Dynamics 365 admin, <code>az login --tenant &lt;ID&gt; --allow-no-subscriptions</code>. Report generation is asynchronous (Retry-After ≈ 5 min). Every fetch is stored in <code>data/</code>, building a long-term history beyond the 30-day window.</p></div>
  <div class="card"><h3>2 · Import files</h3><div class="drop" id="drop">Drop CSV / JSON / .gz here or <button data-act="pick">choose files</button><br><small>Both report types are detected automatically · daily rows are merged per date</small></div></div>
  <div class="card"><h3>3 · Demo</h3><button data-act="demo">Load demo data (90 days, synthetic)</button></div></div>`;
  const d = $('#drop'); ['dragover', 'dragenter'].forEach((e) => d.addEventListener(e, (ev) => { ev.preventDefault(); d.classList.add('over'); })); ['dragleave', 'drop'].forEach((e) => d.addEventListener(e, () => d.classList.remove('over')));
  try { const r = await (await fetch('/api/status')).json(); $('#liveStatus').innerHTML = r.az ? `Azure CLI signed in as <b>${esc(r.user)}</b> (tenant ${esc(r.tenant)}).` : esc(r.error); if (r.az) $('#lvTenant').value = r.tenant; $('#lvGo').disabled = !r.az; }
  catch { $('#liveStatus').textContent = 'No local server reachable (app opened without `node server.mjs`) – live fetch unavailable, file import still works.'; $('#lvGo').disabled = true; }
}
async function liveFetch() {
  const reports = [$('#lvR1').checked && 'FeatureDetailsPerResource', $('#lvR2').checked && 'BillingDetailsPerEnvironment'].filter(Boolean); if (!reports.length) return;
  const log = $('#lvLog'); log.hidden = false; log.textContent = ''; $('#lvGo').disabled = true; let ok = 0;
  for (const report of reports) {
    const body = { report, granularity: $('#lvGran').value, startDate: $('#lvStart').value, endDate: $('#lvEnd').value, tenant: $('#lvTenant').value.trim() || undefined };
    const r = await fetch('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json();
    if (!r.ok) { log.textContent += `${report}: ${j.error}\n`; continue; }
    for (;;) {
      await new Promise((s) => setTimeout(s, 2000)); const job = await (await fetch('/api/jobs/' + j.id)).json();
      const cd = job.status === 'waiting' ? `\n⏳ next poll in ${Math.max(0, Math.round((job.nextPollAt - Date.now()) / 1000))} s` : '';
      log.textContent = `[${report}] ${job.status}\n` + job.log.join('\n') + cd; log.scrollTop = log.scrollHeight;
      if (job.status === 'error') break;
      if (job.status === 'done') { const res = ingest(job.rows, `${report} ${body.startDate}…${body.endDate} (live)`); if (res) ok++; break; }
    }
  }
  $('#lvGo').disabled = false;
  if (ok) { quick('all'); await save(); toast('Live data loaded'); refresh(); }
}
async function loadHistory() {
  try { const h = await (await fetch('/api/history')).json(); let n = 0; for (const rows of [h.feature.rows, h.billing.rows]) if (rows.length && ingest(rows, 'Server history')) n += rows.length; if (n) { quick('all'); await save(); toast(`History loaded: ${h.feature.days} feature days, ${h.billing.days} billing days`); closeModal(); refresh(); } else toast('No stored history in data/ yet'); }
  catch { toast('Server not reachable'); }
}

// ---------- Events ----------
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]'); if (!t) return; const a = t.dataset.act, v = t.dataset.v;
  if (a === 'tab') { S.tab = v; $('#drawer').hidden = true; refresh(); }
  else if (a === 'demo') { closeModal(); loadDemo(); }
  else if (a === 'open-data') openData();
  else if (a === 'close-modal') closeModal();
  else if (a === 'close-drawer') $('#drawer').hidden = true;
  else if (a === 'agent') agentDrawer(v);
  else if (a === 'reset') { S.f = { from: '', to: '', env: '', product: '', harness: '', agent: '', feature: '', channel: '', model: '' }; refresh(); }
  else if (a === 'sort') { const s = S.sort[t.dataset.t]; const k = t.dataset.k; s.d = s.k === k ? -s.d : (['key', 'env', 'product', 'harness', 'top', 'date', 'agent', 'scenario', 'feature', 'channel', 'knowledge', 'tool', 'model'].includes(k) ? 1 : -1); s.k = k; render(); }
  else if (a === 'pick') $('#fileInput').click();
  else if (a === 'live') liveFetch();
  else if (a === 'history') loadHistory();
  else if (a === 'csv-raw') csvRaw();
  else if (a === 'csv-pivot') csvPivot();
  else if (a === 'clear') { S.feat = []; S.bill = []; S.src = ''; S.demo = false; idbSet('data', null); refresh(); toast('Stored data deleted'); }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.f) { S.f[t.dataset.f] = t.value; render(); renderFilters(); }
  else if (t.dataset.quick !== undefined) { if (t.value) quick(t.value); refresh(); }
  else if (t.dataset.pv) { S.pivot[t.dataset.pv] = t.value; render(); }
  else if (t.dataset.set) { S.set[t.dataset.set] = t.dataset.set === 'cur' ? t.value : parseFloat(t.value) || 0; localStorage.setItem('cct.set', JSON.stringify(S.set)); toast('Saved'); }
  else if (t.id === 'fileInput') { importFiles([...t.files]); t.value = ''; }
});
document.addEventListener('input', (e) => { if (e.target.dataset.q !== undefined) { S.rawQ = e.target.value; const pos = e.target.selectionStart; render(); const q = $('[data-q]'); q.focus(); q.setSelectionRange(pos, pos); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) importFiles([...e.dataTransfer.files]); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); $('#drawer').hidden = true; } });

(async function init() {
  renderTabs();
  const d = await idbGet('data').catch(() => null);
  if (d && (d.feat?.length || d.bill?.length)) { Object.assign(S, { feat: d.feat || [], bill: d.bill || [], src: d.src || '', demo: !!d.demo }); quick('30'); }
  refresh();
  const q = new URLSearchParams(location.search); if (q.get('demo') === '1') loadDemo();
})();
