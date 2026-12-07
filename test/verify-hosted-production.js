#!/usr/bin/env node
/** Hosted production write rule (AE-015). No network. Secrets are built here and must not appear in findings. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const parse = require('../src/cli/discovery/parse');
const { clientInventory } = require('../src/cli/simulate');
const risk = require('../src/engine/agentRiskEngine');
const securityGraph = require('../src/engine/securityGraph');
const exposure = require('../src/engine/exposurePathEngine');

const FIXTURE = path.join(__dirname, 'fixtures', 'hosted-production.json');
let passed = 0;
let failed = 0;
function ok(name, condition) {
  if (condition) { passed += 1; console.log(`  ok ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}`); }
}

function token(prefix, mode, fill) {
  return `${prefix}_${mode}_${fill}`;
}

function jwt(role) {
  const pack = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${pack({ alg: 'none', typ: 'JWT' })}.${pack({ role, ref: 'fixture' })}.${'d'.repeat(16)}`;
}

const secrets = {
  '$stripe-live': token('sk', 'live', 'a'.repeat(24)),
  '$stripe-test': token('sk', 'test', 'b'.repeat(24)),
  '$stripe-restricted': token('rk', 'live', 'c'.repeat(24)),
  '$stripe-publishable': token('pk', 'live', 'e'.repeat(24)),
  '$supabase-service': jwt('service_role'),
  '$supabase-anon': jwt('anon'),
  '$supabase-secret': `sb_secret_${'f'.repeat(24)}`,
};
const planted = Object.values(secrets);

function fill(value) {
  if (typeof value === 'string') {
    if (Object.prototype.hasOwnProperty.call(secrets, value)) return secrets[value];
    if (value.startsWith('$')) throw new Error(`unfilled fixture marker ${value}`);
    return value;
  }
  if (Array.isArray(value)) return value.map(fill);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, child] of Object.entries(value)) out[key] = fill(child);
    return out;
  }
  return value;
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'boppi-hosted-'));
fs.mkdirSync(path.join(home, 'notes'), { recursive: true });

function scan(servers) {
  const inventory = clientInventory({
    mergedServers: parse.mapServers(servers),
    clientKey: 'cursor',
    label: 'Cursor',
    source: 'cursor',
    configPath: path.join(home, 'case.json'),
    observedAt: '2026-11-19T00:00:00.000Z',
    home,
  });
  const assessed = risk.assess(inventory.agents[0], inventory.permissions, inventory.mcpServers, { now: '2026-11-19T00:00:00.000Z' });
  const paths = exposure.findPaths(securityGraph.buildGraph({
    agents: inventory.agents, integrations: [], permissions: inventory.permissions, mcpServers: inventory.mcpServers,
  }));
  const findings = assessed.findings.filter(finding => !finding.status || finding.status === 'open');
  const severities = new Set(findings.map(finding => finding.severity));
  for (const item of paths) severities.add(item.severity);
  return { assessed, findings, severities, servers: inventory.mcpServers };
}

function rulePoints(findings) {
  return findings.reduce((sum, finding) => sum + risk.SEVERITY_POINTS[finding.severity], 0);
}

ok('high findings are 45 points', risk.SEVERITY_POINTS.high === 45 && risk.THRESHOLDS.high === 50);

const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const leaked = [];
for (const entry of fixture.cases) {
  const result = scan(fill(entry.servers));
  const dumped = JSON.stringify(result);
  for (const secret of planted) {
    if (dumped.includes(secret)) leaked.push(entry.id);
  }
  const rules = new Set(result.findings.map(finding => finding.ruleId));
  const server = result.servers[0];
  const productionClass = server && server.productionClass ? server.productionClass : null;
  ok(`${entry.id} class ${entry.expectClass}`, productionClass === entry.expectClass);
  if (entry.expectFamily) ok(`${entry.id} family ${entry.expectFamily}`, server && server.productionFamily === entry.expectFamily);
  if (entry.expectCredential) ok(`${entry.id} credential ${entry.expectCredential}`, server && server.productionCredential === entry.expectCredential);
  ok(`${entry.id} rule ${entry.expectRule ? 'fires' : 'does not fire'}`, rules.has('AE-015') === entry.expectRule);
  if (entry.expectRule) {
    const rule = result.findings.find(finding => finding.ruleId === 'AE-015');
    const others = rulePoints(result.findings.filter(finding => finding.ruleId !== 'AE-015'));
    const factors = result.assessed.contributingFactors;
    ok(`${entry.id} severity is high`, rule && rule.severity === 'high' && result.severities.has('high') && !result.severities.has('critical'));
    ok(`${entry.id} adds exactly 45 rule points`, factors.rulePoints === others + 45);
    ok(`${entry.id} score adds those 45 points`, result.assessed.score === Math.min(100, Math.round((factors.rulePoints + factors.permissionPoints) * factors.staleFactor)));
  } else {
    ok(`${entry.id} adds no high production points`, !rules.has('AE-015'));
  }
  if (entry.expectKeepsMedium) ok(`${entry.id} keeps medium`, result.severities.has('medium') && !result.severities.has('critical') && !result.severities.has('high'));
  if (entry.expectNoHigh) ok(`${entry.id} is not high`, !result.severities.has('high') && !result.severities.has('critical'));
  if (entry.expectTier) {
    const tiers = new Map((server.tools || []).map(tool => [tool.name, tool.action_tier]));
    for (const [name, tier] of Object.entries(entry.expectTier)) {
      ok(`${entry.id} ${name} is ${tier}`, tiers.get(name) === tier);
    }
  }
}
ok('planted secret values are not in the scan result', leaked.length === 0);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log(`\n${passed} passed`);
