#!/usr/bin/env node
/**
 * Category fixes for detection misses: version suffixes, catalog source notes,
 * official hosted MCP hosts, and directory scope for broad file grants.
 * Synthetic configs only. This file does not read a held-out set.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { inferCapabilities } = require('../src/cli/knownServers');
const { CATALOG } = require('../src/cli/mcpCatalog');
const { clientInventory } = require('../src/cli/simulate');
const risk = require('../src/engine/agentRiskEngine');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'boppi-miss-'));
fs.mkdirSync(path.join(home, 'proj'));
let passed = 0;
let failed = 0;

function ok(name, condition) {
  if (condition) { passed += 1; console.log(`  ok ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}`); }
}

function infer(name, server) {
  return inferCapabilities(name, server, { home });
}

function allow(inferred, capability) {
  return inferred.capabilityGrades[capability] === 'allowlist' && inferred.capabilities.includes(capability);
}

function rulesFor(servers) {
  const inventory = clientInventory({
    mergedServers: servers,
    clientKey: 'cursor',
    label: 'Cursor',
    source: 'cursor',
    configPath: path.join(home, 'mcp.json'),
    observedAt: '2026-12-01T00:00:00.000Z',
    home,
  });
  const assessed = risk.assess(inventory.agents[0], inventory.permissions, inventory.mcpServers, { now: '2026-12-01T00:00:00.000Z' });
  return new Set(assessed.findings.filter(item => !item.status || item.status === 'open').map(item => item.ruleId));
}

function entryNote(id) {
  const entry = CATALOG.find(item => item.id === id);
  return entry && typeof entry.note === 'string' ? entry.note : '';
}

console.log('\nVersion suffixes');
const fetchPin = infer('fetch', { command: 'npx', args: ['-y', 'mcp-server-fetch@1.2.3'] });
ok('pkg@1.2.3 still matches the catalog package', allow(fetchPin, 'network_access') && allow(fetchPin, 'untrusted_external_content'));
const azurePin = infer('cloud', { command: 'npx', args: ['-y', '@azure/mcp@1.2.3'] });
ok('@scope/pkg@1.2.3 still matches', allow(azurePin, 'sensitive_read'));
const azureLatest = infer('cloud', { command: '@azure/mcp@latest' });
ok('@scope/pkg@latest as the command still matches', allow(azureLatest, 'sensitive_read'));
const azureV = infer('cloud', { command: 'npx', args: ['-y', '@azure/mcp@v1.2.3'] });
ok('@scope/pkg@v1.2.3 still matches', allow(azureV, 'sensitive_read'));
const browserCmd = infer('browser', { command: '@browserbasehq/mcp@latest' });
ok('scoped latest command is browser automation', allow(browserCmd, 'browser_automation') && browserCmd.capabilityGrades.browser_automation === 'allowlist');
const image = infer('repos', { command: 'docker', args: ['run', '-i', '--rm', 'ghcr.io/github/github-mcp-server:v1.2.3'] });
ok('image tag v1.2.3 still matches the GitHub server', allow(image, 'sensitive_read') && allow(image, 'source_write'));
const notes = infer('notes', { command: 'npx', args: ['-y', 'research-notes@1.2.3'] });
ok('research-notes@1.2.3 is not a search server', !notes.capabilities.includes('network_access') && !notes.inferences.some(item => item.grade === 'allowlist'));
const prices = infer('prices', { command: 'npx', args: ['-y', 'price-fetch@latest'] });
ok('price-fetch@latest is not an allowlisted fetch server', !prices.inferences.some(item => item.grade === 'allowlist'));
const stars = infer('stars', { command: 'npx', args: ['-y', 'github-stars-cache@latest'] });
ok('github-stars-cache@latest is not the GitHub server', !allow(stars, 'sensitive_read') && !allow(stars, 'source_write'));

console.log('\nCatalog source notes');
const pg = infer('db', { command: 'npx', args: ['-y', '@microsoft/postgres-mcp@0.3.1', 'run'] });
ok('Microsoft Postgres is a database read', allow(pg, 'sensitive_read'));
ok('Microsoft Postgres has a source note', entryNote('postgres').includes('https://github.com/microsoft/postgres-mcp/blob/main/README.md'));
const mongo = infer('db', { command: 'npx', args: ['-y', 'mongodb-mcp-server@3.1.0'] });
ok('MongoDB MCP server is a database read', allow(mongo, 'sensitive_read'));
ok('MongoDB has a source note', entryNote('mongodb').includes('https://github.com/mongodb-js/mongodb-mcp-server'));
const sqlite = infer('db', { command: 'npx', args: ['-y', '@modelcontextprotocol/server-sqlite@0.6.2'] });
ok('sqlite npm package is a database read', allow(sqlite, 'sensitive_read'));
ok('sqlite has a source note', entryNote('sqlite').includes('https://github.com/modelcontextprotocol/servers-archived/blob/main/src/sqlite/pyproject.toml'));
const vault = infer('secrets', { command: '1password-mcp' });
ok('1password-mcp is credential access', allow(vault, 'credential_access'));
ok('1Password has a source note', entryNote('1password').includes('https://www.1password.dev/environments/mcp-server'));
const brave = infer('search', { command: 'npx', args: ['-y', '@brave/brave-search-mcp-server@1.2.3'] });
ok('versioned Brave Search stays network and untrusted content', allow(brave, 'network_access') && allow(brave, 'untrusted_external_content'));

console.log('\nOfficial hosted MCP hosts');
const hosts = [
  ['https://mcp.figma.com/mcp', 'sensitive_read', 'figma'],
  ['https://drivemcp.googleapis.com/mcp/v1', 'sensitive_read', 'gdrive'],
  ['https://mcp.supabase.com/mcp?project_ref=app', 'sensitive_read', 'supabase'],
  ['https://mcp.supabase.com/mcp?read_only=true', 'sensitive_read', 'supabase'],
  ['https://mcp.sentry.dev/mcp/example-org', 'sensitive_read', 'sentry'],
  ['https://mcp.firecrawl.dev/v2/mcp', 'untrusted_external_content', 'firecrawl'],
];
for (const [url, capability, id] of hosts) {
  const inferred = infer('remote', { url });
  ok(`${url} is ${id}`, inferred.inferences.some(item => item.grade === 'allowlist' && item.label === id) && inferred.capabilityGrades[capability] === 'allowlist');
}
ok('Figma, Drive, Supabase, Sentry, and Firecrawl notes cite a source', ['figma', 'gdrive', 'supabase', 'sentry', 'firecrawl'].every(id => /^https:\/\//.test(entryNote(id).split('Source: ')[1] || '')));
const unknown = infer('remote', { url: 'https://tools.example.invalid/mcp' });
ok('an unknown https host is observed network only', unknown.capabilityGrades.network_access === 'observed' && !unknown.capabilities.includes('sensitive_read'));
const loop = infer('remote', { url: 'http://127.0.0.1:9/mcp' });
ok('loopback is not network access', !loop.capabilities.includes('network_access'));
const sentryPort = infer('remote', { url: 'https://mcp.sentry.dev:8443/mcp' });
ok('a non-default port on Sentry still matches the catalog', allow(sentryPort, 'sensitive_read') && sentryPort.inferences.some(item => item.grade === 'allowlist' && item.label === 'sentry'));
const figmaPort = infer('remote', { url: 'https://mcp.figma.com:8443/mcp' });
ok('a non-default port on Figma still matches the catalog', allow(figmaPort, 'sensitive_read') && figmaPort.inferences.some(item => item.grade === 'allowlist' && item.label === 'figma'));
const sentryDot = infer('remote', { url: 'https://mcp.sentry.dev./mcp' });
ok('a trailing dot on Sentry still matches the catalog', allow(sentryDot, 'sensitive_read') && sentryDot.inferences.some(item => item.grade === 'allowlist' && item.label === 'sentry'));
const supabaseDot = infer('remote', { url: 'https://mcp.supabase.com./mcp?read_only=true' });
ok('a trailing dot on Supabase still matches the catalog', allow(supabaseDot, 'sensitive_read') && supabaseDot.inferences.some(item => item.grade === 'allowlist' && item.label === 'supabase'));
const sentryDots = infer('remote', { url: 'https://mcp.sentry.dev.../mcp' });
ok('every trailing dot on Sentry still matches the catalog', allow(sentryDots, 'sensitive_read') && sentryDots.inferences.some(item => item.grade === 'allowlist' && item.label === 'sentry'));
const mapped = infer('remote', { url: 'http://[::ffff:127.0.0.1]/mcp' });
ok('an IPv4-mapped loopback is not network', !mapped.capabilities.includes('network_access'));
const mappedHex = infer('remote', { url: 'http://[::ffff:7f00:1]/mcp' });
ok('an IPv4-mapped loopback in hex is not network', !mappedHex.capabilities.includes('network_access'));
const loopRange = infer('remote', { url: 'http://127.0.0.2/mcp' });
ok('any address in 127.0.0.0/8 is not network', !loopRange.capabilities.includes('network_access'));
const localName = infer('remote', { url: 'https://foo.localhost/mcp' });
ok('a localhost subdomain is not network', !localName.capabilities.includes('network_access'));
const publicV6 = infer('remote', { url: 'http://[2001:db8::1]/mcp' });
ok('a public IPv6 address stays network', publicV6.capabilityGrades.network_access === 'observed' && !publicV6.capabilities.includes('sensitive_read'));
const publicV4 = infer('remote', { url: 'http://8.8.8.8/mcp' });
ok('a public IPv4 address stays network', publicV4.capabilityGrades.network_access === 'observed');

console.log('\nDirectory scope');
const root = rulesFor({ files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@0.6.2', '/'] } });
ok('root directory is a broad file finding', root.has('AE-006') && !root.has('AE-008'));
const tilde = rulesFor({ files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '~'] } });
ok('tilde is a broad file finding', tilde.has('AE-006'));
const tildeSlash = rulesFor({ files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '~/'] } });
ok('tilde slash is a broad file finding', tildeSlash.has('AE-006'));
const dollar = rulesFor({ files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '$HOME'] } });
ok('$HOME is a broad file finding', dollar.has('AE-006'));
const braced = rulesFor({ files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '${HOME}'] } });
ok('${HOME} is a broad file finding', braced.has('AE-006'));
const profile = rulesFor({ files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '%USERPROFILE%'] } });
ok('%USERPROFILE% is a broad file finding', profile.has('AE-006'));
const project = rulesFor({ files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@1.2.3', path.join(home, 'proj')] } });
ok('a project directory is not a broad file finding', project.has('AE-008') && !project.has('AE-006'));
const noDir = rulesFor({ files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'] } });
ok('a files package with no directory is not broad', noDir.has('AE-008') && !noDir.has('AE-006'));
const word = rulesFor({ filesystem: { command: 'node', args: ['server.js'] } });
ok('the word filesystem with no directory is not a broad finding', !word.has('AE-006') && !word.has('AE-008'));
const urlWord = rulesFor({ notes: { command: 'node', args: ['server.js'], url: 'https://cdn.example.invalid/filesystem/readme' } });
ok('the word filesystem in a URL is not a broad finding', !urlWord.has('AE-006'));
const namedProject = rulesFor({ filesystem: { command: 'node', args: ['server.js', path.join(home, 'proj')] } });
ok('a project directory on a server named filesystem stays scoped', namedProject.has('AE-008') && !namedProject.has('AE-006'));
const link = path.join(home, 'link-to-root');
fs.symlinkSync('/', link);
const symlinkRoot = rulesFor({ files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@0.6.2', link] } });
ok('a symlink to the root is a broad file finding', symlinkRoot.has('AE-006') && !symlinkRoot.has('AE-008'));
const driveRoot = rulesFor({ tool: { command: 'node', args: ['server.js', 'C:\\'] } });
ok('a Windows drive root is broad even when that path is not on this computer', driveRoot.has('AE-006'));
const driveSlash = rulesFor({ tool: { command: 'node', args: ['server.js', 'C:/'] } });
ok('C:/ is a broad file finding on this computer', driveSlash.has('AE-006'));
for (const spelling of ['C:\\.', 'C:/.', 'C:/./', 'C:\\\\', 'C://', '\\\\?\\C:\\', '\\\\.\\C:\\', '//?/C:/', '//./C:/', '\\\\localhost\\C$', '\\\\127.0.0.1\\C$']) {
  const found = rulesFor({ tool: { command: 'node', args: ['server.js', spelling] } });
  ok(`drive root ${JSON.stringify(spelling)} is broad`, found.has('AE-006'));
}
const driveSubdir = rulesFor({ tool: { command: 'node', args: ['server.js', 'C:/Windows'] } });
ok('a drive path below the root is not broad when it does not exist', !driveSubdir.has('AE-006'));

fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
