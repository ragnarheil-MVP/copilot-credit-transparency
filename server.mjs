// Copilot Credit Transparenz – lokaler Server (keine Abhängigkeiten, Node >= 18)
// Aufgaben: Static Hosting, Live-Abruf der Power-Platform-Lizenzberichte über die Azure CLI
// (delegierte Anmeldung, wie in der Microsoft-Doku), Langzeit-Historie auf Platte.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 4173);
const API_BASE = 'https://api.powerplatform.com/copilotstudio/licensing/reports';
const API_VERSION = '2024-10-01';
const REPORTS = ['FeatureDetailsPerResource', 'BillingDetailsPerEnvironment'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const jobs = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- CSV (Fallback, falls der Dienst CSV statt JSON liefert) ----------
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  const head = (rows.shift() || []).map((h) => h.replace(/^﻿/, '').trim());
  return rows.filter((r) => r.length > 1 || r[0]).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

// ---------- Azure CLI ----------
async function az(args) {
  const { stdout } = await run('az', args, { timeout: 60000, maxBuffer: 10 * 1024 * 1024 });
  return stdout.trim();
}
async function getToken(tenant) {
  const args = ['account', 'get-access-token', '--resource', 'https://api.powerplatform.com', '--query', 'accessToken', '-o', 'tsv'];
  if (tenant) args.push('--tenant', tenant);
  const t = await az(args);
  if (!t) throw new Error('Kein Token erhalten. Bitte `az login --tenant <ID> --allow-no-subscriptions` ausführen.');
  return t;
}

// ---------- Report-Job (Submit -> Poll -> Download) ----------
function log(job, msg) { job.log.push(`${new Date().toLocaleTimeString('de-DE')}  ${msg}`); }

async function runJob(job) {
  const { report, granularity, startDate, endDate, tenant } = job.params;
  try {
    let token = await getToken(tenant);
    const auth = () => ({ Authorization: `Bearer ${token}` });
    log(job, `Sende ${report} (${granularity}) ${startDate} … ${endDate}`);
    const sub = await fetch(`${API_BASE}/${report}?api-version=${API_VERSION}`, {
      method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ startDate, endDate, granularity, format: 'json' }),
    });
    if (sub.status === 429) throw new Error(`Dienstschutz (429). Mindestens ${sub.headers.get('retry-after') || '?'} Sekunden warten, dann erneut versuchen.`);
    if (sub.status !== 202) throw new Error(`Übermittlung fehlgeschlagen: HTTP ${sub.status} ${(await sub.text()).slice(0, 300)}`);
    const opUrl = sub.headers.get('location');
    if (!opUrl) throw new Error('Antwort enthielt keinen Location-Header.');
    let wait = parseInt(sub.headers.get('retry-after'), 10);
    if (!Number.isFinite(wait) || wait <= 0) throw new Error('Ungültiger Retry-After-Header bei der Übermittlung.');
    log(job, `Angenommen (202). Operation: ${opUrl}`);

    const deadline = Date.now() + 2 * 3600e3;
    let poll, op;
    for (;;) {
      job.status = 'waiting'; job.nextPollAt = Date.now() + wait * 1000;
      log(job, `Warte ${wait} s bis zur nächsten Abfrage …`);
      await sleep(wait * 1000);
      if (Date.now() > deadline) throw new Error('Zeitüberschreitung (2 h).');
      job.status = 'polling';
      poll = await fetch(opUrl, { headers: auth() });
      if (poll.status === 401) { token = await getToken(tenant); poll = await fetch(opUrl, { headers: auth() }); }
      if (poll.status !== 200) throw new Error(`Statusabfrage: HTTP ${poll.status}`);
      op = await poll.json();
      log(job, `Status: ${op.status}`);
      if (op.status === 'Running') {
        wait = parseInt(poll.headers.get('retry-after'), 10);
        if (!Number.isFinite(wait) || wait <= 0) throw new Error('Running ohne gültigen Retry-After – Abbruch (nicht in enger Schleife abfragen).');
        continue;
      }
      break;
    }
    if (op.status === 'Failed') throw new Error(`Berichtserzeugung fehlgeschlagen: ${op.error || 'unbekannt'}`);
    if (op.status !== 'Succeeded' || !op.fileName) throw new Error(`Unerwarteter Status: ${op.status}`);
    const dlUrl = poll.headers.get('location');
    if (!dlUrl) throw new Error('Succeeded ohne Download-Location.');
    job.status = 'downloading'; log(job, `Lade ${op.fileName} …`);
    const dl = await fetch(dlUrl, { headers: auth() });
    if (dl.status !== 200) throw new Error(`Download: HTTP ${dl.status}`);
    let buf = Buffer.from(await dl.arrayBuffer());
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
    const text = buf.toString('utf8').replace(/^﻿/, '');
    const rows = text.trimStart().startsWith('[') ? JSON.parse(text) : parseCsv(text);
    if (!Array.isArray(rows)) throw new Error('Heruntergeladene Datei ist kein Array.');
    await fs.mkdir(DATA, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = `${report}_${granularity}_${startDate}_${endDate}_${stamp}.json`;
    await fs.writeFile(path.join(DATA, file), JSON.stringify({ report, granularity, startDate, endDate, fetchedAt: new Date().toISOString(), rows }));
    job.rows = rows; job.file = file; job.status = 'done';
    log(job, `Fertig: ${rows.length} Zeilen gespeichert (${file}).`);
  } catch (e) {
    job.status = 'error'; job.error = String(e.message || e); log(job, `FEHLER: ${job.error}`);
  }
}

// ---------- Historie ----------
async function loadHistory(report) {
  let files = [];
  try { files = (await fs.readdir(DATA)).filter((f) => f.startsWith(report + '_Daily_') && f.endsWith('.json')); } catch { /* leer */ }
  const parsed = [];
  for (const f of files) { try { parsed.push(JSON.parse(await fs.readFile(path.join(DATA, f), 'utf8'))); } catch { /* defekt */ } }
  parsed.sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt));
  const dateKey = report === 'FeatureDetailsPerResource' ? 'ConsumptionDate' : 'BilledDate';
  const byDate = new Map();
  const loose = [];
  for (const p of parsed) {
    const perDate = new Map();
    for (const r of p.rows) { const d = String(r[dateKey] || '').slice(0, 10); if (!d) { loose.push(r); continue; } (perDate.get(d) || perDate.set(d, []).get(d)).push(r); }
    for (const [d, rs] of perDate) byDate.set(d, rs); // neuere Datei überschreibt den Tag (späte Korrekturen)
  }
  return { rows: [...byDate.values()].flat(), files: parsed.length, days: byDate.size };
}

// ---------- HTTP ----------
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const readBody = (req) => new Promise((ok, no) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e6) no(new Error('zu groß')); }); req.on('end', () => ok(b)); req.on('error', no); });
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) return json(res, 403, { error: 'Origin nicht erlaubt' });

    if (url.pathname === '/api/status') {
      try { const acc = JSON.parse(await az(['account', 'show', '-o', 'json'])); return json(res, 200, { az: true, user: acc.user?.name, tenant: acc.tenantId }); }
      catch (e) { return json(res, 200, { az: false, error: 'Azure CLI nicht gefunden oder nicht angemeldet (az login --allow-no-subscriptions).' }); }
    }
    if (url.pathname === '/api/jobs' && req.method === 'POST') {
      const p = JSON.parse(await readBody(req) || '{}');
      if (!REPORTS.includes(p.report)) return json(res, 400, { error: 'Unbekannter Bericht' });
      if (!isDate(p.startDate) || !isDate(p.endDate)) return json(res, 400, { error: 'Datum im Format yyyy-MM-dd' });
      if (!['Daily', 'Summary'].includes(p.granularity)) p.granularity = 'Daily';
      if (p.tenant && !/^[0-9a-fA-F-]{36}$|^[\w.-]+\.\w+$/.test(p.tenant)) return json(res, 400, { error: 'Ungültige Tenant-ID' });
      const job = { id: crypto.randomUUID(), params: p, status: 'starting', log: [], created: Date.now() };
      jobs.set(job.id, job); runJob(job);
      return json(res, 202, { id: job.id });
    }
    const m = url.pathname.match(/^\/api\/jobs\/([\w-]+)$/);
    if (m) {
      const job = jobs.get(m[1]); if (!job) return json(res, 404, { error: 'unbekannt' });
      const { rows, ...meta } = job;
      return json(res, 200, { ...meta, rowCount: rows?.length, ...(job.status === 'done' ? { rows } : {}) });
    }
    if (url.pathname === '/api/history') {
      const [f, b] = await Promise.all(REPORTS.map(loadHistory));
      return json(res, 200, { feature: f, billing: b });
    }

    // statische Dateien
    let rel = decodeURIComponent(url.pathname); if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('403'); }
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (e) {
    if (e.code === 'ENOENT') { res.writeHead(404); return res.end('404'); }
    json(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Copilot Credit Transparenz läuft auf http://127.0.0.1:${PORT}`));
