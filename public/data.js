'use strict';
// ===== Daten: Parsing, Normalisierung, Merge, Demo-Generator =====
const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const str = (v, d = '') => (v === null || v === undefined || v === '' ? d : String(v));

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',' || c === ';') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  const head = (rows.shift() || []).map((h) => h.replace(/^﻿/, '').trim());
  return rows.filter((r) => r.length > 1 || r[0]).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

async function readFileRows(file) {
  let buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    const ds = new DecompressionStream('gzip');
    buf = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(ds)).arrayBuffer());
  }
  const text = new TextDecoder().decode(buf).replace(/^﻿/, '');
  return text.trimStart().startsWith('[') || text.trimStart().startsWith('{') ? [].concat(JSON.parse(text).rows || JSON.parse(text)) : parseCsv(text);
}

const isFeatureRow = (r) => 'BilledCredits' in r || 'NonBilledCredits' in r;
const isBillingRow = (r) => 'CapacityPackCreditsConsumed' in r || 'PayGoConsumedQuantity' in r;
const day = (v) => String(v || '').slice(0, 10);

function normFeature(r) {
  const billed = num(r.BilledCredits), non = num(r.NonBilledCredits);
  return {
    date: day(r.ConsumptionDate), platform: str(r.BillingPlatform, '(n/a)'),
    envId: str(r.EnvironmentID), env: str(r.EnvironmentName, str(r.EnvironmentID, '(unbekannt)')), envType: str(r.EnvironmentType, '(n/a)'),
    resId: str(r.ResourceID), agent: str(r.ResourceName, str(r.ResourceID, '(ohne Name)')), resType: str(r.ResourceType, '(n/a)'),
    product: str(r.Product, '(n/a)'), harness: str(r.HarnessType, '(n/a)'), scenario: str(r.ScenarioName, '(n/a)'),
    feature: str(r.Feature, '(n/a)'), channel: str(r.Channel, '(n/a)'), knowledge: str(r.KnowledgeSources, '(keine)'),
    tool: str(r.ToolUsed, '(keins)'), model: str(r.LLMModel, '(n/a)'),
    billed, non, total: billed + non,
  };
}
function normBilling(r) {
  const cap = num(r.CapacityPackCreditsConsumed), pg = num(r.PayGoConsumedQuantity);
  return {
    date: day(r.BilledDate), platform: str(r.BillingPlatform, '(n/a)'), tenant: str(r.TenantID),
    envId: str(r.EnvironmentID), env: str(r.EnvironmentName, str(r.EnvironmentID, '(unbekannt)')), envType: str(r.EnvironmentType, '(n/a)'),
    entitlement: str(r.EntitlementID, '(keine)'), policy: str(r.BillingPolicyId, '(keine)'),
    allocated: num(r.AllocatedCapacityPackCredits), cap, paygo: pg, total: cap + pg,
  };
}

// Tageszeilen werden pro Datum ersetzt (späte Korrekturen innerhalb des 30-Tage-Fensters), Summary-Zeilen komplett.
function mergeRows(oldRows, newRows) {
  if (!oldRows.length) return newRows.slice();
  const dated = new Set(newRows.filter((r) => r.date).map((r) => r.date));
  const hasSummary = newRows.some((r) => !r.date);
  return oldRows.filter((r) => (r.date ? !dated.has(r.date) : !hasSummary)).concat(newRows);
}

// ===== Demo-Generator (deterministisch) =====
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

function buildDemo(days = 90) {
  const rnd = mulberry32(20261130);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const envs = [
    { id: 'e1a1b2c3-0001-4000-8000-000000000001', name: 'Contoso Produktion', type: 'Production', alloc: 1000000, policy: 'bp-0001-prod' },
    { id: 'e1a1b2c3-0002-4000-8000-000000000002', name: 'Contoso Test', type: 'Sandbox', alloc: 36000, policy: '' },
    { id: 'e1a1b2c3-0003-4000-8000-000000000003', name: 'HR Self-Service', type: 'Production', alloc: 280000, policy: 'bp-0002-hr' },
    { id: 'e1a1b2c3-0004-4000-8000-000000000004', name: 'Vertrieb Entwicklung', type: 'Developer', alloc: 150000, policy: '' },
    { id: 'e1a1b2c3-0005-4000-8000-000000000005', name: 'Finanzen Produktion', type: 'Production', alloc: 200000, policy: 'bp-0003-fin' },
  ];
  const features = {
    'Generative answers': 0.0, 'Classic answers': 1.0, 'Agent flow actions': 0.0, 'Text and generative AI tools (premium)': 0.0,
    'Tenant graph grounding': 0.0, 'Autonomous actions': 0.0, 'Computer use': 0.0, 'Content processing': 0.0,
  }; // Wert = Anteil nicht abgerechnet
  const channels = ['Teams', 'Web-Chat', 'Microsoft 365 Copilot', 'SharePoint', 'Telefonie', 'Autonomous', 'Test-Canvas'];
  const models = ['GPT-4.1 mini', 'GPT-4.1', 'GPT-5 Chat', 'GPT-5 Reasoning', 'Claude Sonnet', 'Claude Opus', 'o4-mini'];
  const knowledge = ['SharePoint: HR-Handbuch', 'SharePoint: Verträge', 'Websites: contoso.com', 'Dataverse: Kunden', 'Graph-Konnektor: ServiceNow', 'Hochgeladene Dateien', '(keine)'];
  const tools = ['(keins)', 'Outlook senden', 'SAP Bestellung', 'Dataverse lesen', 'Power-Automate-Flow', 'MCP: Jira', 'Prompt-Tool: Zusammenfassung', 'HTTP-Aufruf'];
  const agents = [
    ['HR Assistent', 2, 'Copilot Studio', 'Standard', 'HR-Auskunft', 5200, 0.9, 'Teams'],
    ['Kundenservice Bot', 0, 'Copilot Studio', 'Standard', 'Kundenanfragen', 9800, 0.5, 'Web-Chat'],
    ['IT Helpdesk', 0, 'Copilot Studio', 'Microsoft Copilot', 'Ticket-Triage', 6100, 1.4, 'Teams'],
    ['Vertragsprüfer', 0, 'Copilot Studio', 'Microsoft Copilot', 'Dokumentanalyse', 7400, 2.2, 'Autonomous'],
    ['Rechnungs-Agent', 4, 'Copilot Studio', 'Standard', 'Rechnungseingang', 4300, 0.2, 'Autonomous'],
    ['Reisekosten Assistent', 4, 'Copilot Studio', 'Standard', 'Spesen', 1500, 0.6, 'Teams'],
    ['Angebots-Copilot', 3, 'Copilot Studio', 'Microsoft Copilot', 'Angebotserstellung', 2300, 3.0, 'Test-Canvas'],
    ['Wissens-Suche Intern', 0, 'Copilot Studio', 'Standard', 'Enterprise Search', 8700, 0.4, 'Microsoft 365 Copilot'],
    ['Onboarding Buddy', 2, 'Copilot Studio', 'Standard', 'Onboarding', 1900, 1.0, 'Teams'],
    ['Lieferanten-Portal Bot', 4, 'Copilot Studio', 'Standard', 'Lieferantenanfragen', 2600, 0.7, 'Web-Chat'],
    ['Sales Research Agent', 3, 'Copilot Studio', 'Microsoft Copilot', 'Marktanalyse', 3100, 2.6, 'Test-Canvas'],
    ['Test Agent Alpha', 1, 'Copilot Studio', 'Standard', 'Test', 700, 0.0, 'Test-Canvas'],
    ['Test Agent Beta', 1, 'Copilot Studio', 'Standard', 'Test', 450, 0.0, 'Test-Canvas'],
    ['Compliance Wächter', 0, 'Copilot Studio', 'Microsoft Copilot', 'Richtlinienprüfung', 3600, 1.8, 'Autonomous'],
    ['Telefon-Assistent', 0, 'Copilot Studio', 'Standard', 'IVR', 2800, 1.1, 'Telefonie'],
    ['Daten-Zusammenfasser Flow', 4, 'Power Automate', 'Standard', 'AI Builder', 1700, 0.3, 'Autonomous'],
  ].map((a, i) => {
    const fs = Object.keys(features);
    const combos = Array.from({ length: 2 + Math.floor(rnd() * 4) }, () => ({
      feature: pick(fs), channel: rnd() < 0.7 ? a[7] : pick(channels), model: pick(models), knowledge: pick(knowledge), tool: pick(tools), w: 0.3 + rnd(),
    }));
    return { i, id: `a${String(i + 1).padStart(4, '0')}-5e5d-4c1f-9a00-00000000${String(i + 1).padStart(4, '0')}`, name: a[0], env: envs[a[1]], product: a[2], harness: a[3], scenario: a[4], base: a[5], growth: a[6], channel: a[7], combos, start: i === 6 ? days - 18 : 0 };
  });

  const feature = [], billing = [];
  const end = new Date(); end.setUTCHours(0, 0, 0, 0); end.setUTCDate(end.getUTCDate() - 1);
  const dates = Array.from({ length: days }, (_, k) => { const d = new Date(end); d.setUTCDate(end.getUTCDate() - (days - 1 - k)); return d.toISOString().slice(0, 10); });
  const envDay = new Map();

  dates.forEach((date, k) => {
    const dow = new Date(date + 'T00:00:00Z').getUTCDay();
    const wk = dow === 0 ? 0.18 : dow === 6 ? 0.28 : dow === 1 ? 1.15 : 1;
    agents.forEach((a) => {
      if (k < a.start) return;
      const trend = 1 + (a.growth * k) / days * 0.35;
      let spike = 1;
      if (a.name === 'Vertragsprüfer' && k === days - 9) spike = 6.5;       // Ausreißer
      if (a.name === 'Sales Research Agent' && k >= days - 6) spike = 2.8;  // Trendbruch
      if (a.name === 'Test Agent Beta' && k === days - 3) spike = 14;       // vergessener Testlauf
      const cs = a.combos.reduce((s, c) => s + c.w, 0);
      a.combos.forEach((c) => {
        const v = a.base * (c.w / cs) * wk * trend * spike * (0.75 + rnd() * 0.5);
        if (v < 0.5) return;
        const nonShare = features[c.feature];
        const total = Math.round(v * 100) / 100;
        const non = Math.round(total * nonShare * 100) / 100;
        const billed = Math.round((total - non) * 100) / 100;
        feature.push({
          ConsumptionDate: date, BillingPlatform: 'PowerPlatform', EnvironmentID: a.env.id, EnvironmentName: a.env.name, EnvironmentType: a.env.type,
          ResourceID: a.id, ResourceName: a.name, ResourceType: a.product === 'Power Automate' ? 'Flow' : 'Agent', Product: a.product, HarnessType: a.harness,
          ScenarioName: a.scenario, Feature: c.feature, Channel: c.channel, KnowledgeSources: c.knowledge, ToolUsed: c.tool, LLMModel: c.model,
          BilledCredits: billed, NonBilledCredits: non,
        });
        envDay.set(a.env.id + date, (envDay.get(a.env.id + date) || 0) + billed);
      });
    });
  });

  // Billing-Bericht: Kapazitäts-Pack zuerst, Überlauf -> Pay-as-you-go (nur mit Abrechnungsrichtlinie)
  const month = {};
  envs.forEach((e) => {
    dates.forEach((date) => {
      const used = envDay.get(e.id + date) || 0;
      const key = e.id + date.slice(0, 7);
      const before = month[key] || 0;
      const remaining = Math.max(0, e.alloc - before);
      const cap = Math.min(used, remaining);
      const over = used - cap;
      month[key] = before + used;
      billing.push({
        BilledDate: date, BillingPlatform: 'PowerPlatform', TenantID: '00000000-aaaa-4bbb-8ccc-123456789abc', EnvironmentID: e.id, EnvironmentName: e.name, EnvironmentType: e.type,
        EntitlementID: `ent-${e.id.slice(-4)}`, BillingPolicyId: e.policy || null, AllocatedCapacityPackCredits: e.alloc,
        CapacityPackCreditsConsumed: Math.round(cap * 100) / 100, PayGoConsumedQuantity: e.policy ? Math.round(over * 100) / 100 : 0,
      });
    });
  });
  return { feature, billing };
}
