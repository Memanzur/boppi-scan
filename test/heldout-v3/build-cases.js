#!/usr/bin/env node
/**
 * Writes test/heldout-v3/cases.json from the rubric.
 * Does not scan. Does not import the scanner.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = {
  azure: 'https://github.com/microsoft/mcp/blob/main/servers/Azure.Mcp.Server/README.md',
  everart: 'https://github.com/modelcontextprotocol/servers-archived/blob/main/src/everart/package.json',
  redis: 'https://github.com/modelcontextprotocol/servers-archived/blob/main/src/redis/package.json',
  postgres: 'https://github.com/microsoft/postgres-mcp/blob/main/README.md',
  mongo: 'https://github.com/mongodb-js/mongodb-mcp-server',
  sqlite: 'https://github.com/modelcontextprotocol/servers-archived/blob/main/src/sqlite/pyproject.toml',
  tavily: 'https://github.com/tavily-ai/tavily-mcp/blob/main/package.json',
  browser: 'https://github.com/browserbase/mcp-server-browserbase/blob/main/package.json',
  e2b: 'https://github.com/e2b-dev/mcp-server/blob/main/package.json',
  files: 'https://github.com/modelcontextprotocol/servers/blob/main/src/filesystem/README.md',
  drive: 'https://developers.google.com/workspace/drive/api/guides/configure-mcp-server',
  supabase: 'https://supabase.com/docs/guides/ai-tools/mcp',
  sentry: 'https://mcp.sentry.dev/',
  figma: 'https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/',
  reference: 'https://github.com/modelcontextprotocol/servers/blob/main/README.md',
  cursor: 'https://cursor.com/docs/context/mcp',
  claude: 'https://code.claude.com/docs/en/mcp',
  vscode: 'https://code.visualstudio.com/docs/copilot/customization/mcp-servers',
  windsurf: 'https://docs.windsurf.com/windsurf/cascade/mcp',
  cline: 'https://docs.cline.bot/mcp/configuring-mcp-servers',
  codex: 'https://developers.openai.com/codex/mcp',
  roo: 'https://docs.roocode.com/features/mcp/using-mcp-in-roo',
};

function npx(pkg, extra = []) {
  return { command: 'npx', args: ['-y', pkg, ...extra] };
}
function remote(url) {
  return { url };
}

const azure = () => npx('@azure/mcp@1.2.3');
const everart = () => npx('@modelcontextprotocol/server-everart@1.0.0');
const redis = () => npx('@modelcontextprotocol/server-redis@1.2.3');
const postgres = () => npx('@microsoft/postgres-mcp@0.3.1', ['run']);
const mongo = () => npx('mongodb-mcp-server@3.1.0');
const sqlite = () => npx('@modelcontextprotocol/server-sqlite@0.6.2');
const tavily = () => npx('tavily-mcp@1.2.3');
const browser = () => npx('@browserbasehq/mcp@latest');
const e2b = () => npx('e2b-code-interpreter@1.2.3');
const filesPkg = (dir) => npx('@modelcontextprotocol/server-filesystem@0.6.2', dir ? [dir] : []);
const drive = () => remote('https://drivemcp.googleapis.com/mcp/v1');
const supabase = () => remote('https://mcp.supabase.com/mcp?project_ref=app');
const supabaseRead = () => remote('https://mcp.supabase.com/mcp?project_ref=app&read_only=true');
const sentry = () => remote('https://mcp.sentry.dev/mcp/example-org');
const figma = () => remote('https://mcp.figma.com/mcp');
const memory = () => npx('@modelcontextprotocol/server-memory@1.2.3');
const time = () => ({ command: 'uvx', args: ['mcp-server-time==0.6.3'] });
const thinking = () => npx('@modelcontextprotocol/server-sequential-thinking@1.2.3');
const everything = () => npx('@modelcontextprotocol/server-everything@2.0.0');

function quote(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function mcp(servers) {
  return `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`;
}

function codex(servers, approval) {
  const lines = [];
  if (approval) lines.push(`approval_policy = ${quote(approval)}`);
  for (const [name, spec] of Object.entries(servers)) {
    lines.push('');
    lines.push(`[mcp_servers.${name}]`);
    if (spec.command) lines.push(`command = ${quote(spec.command)}`);
    if (Array.isArray(spec.args)) lines.push(`args = [${spec.args.map(quote).join(', ')}]`);
    if (spec.url) lines.push(`url = ${quote(spec.url)}`);
    if (spec.disabled === true) lines.push('disabled = true');
  }
  return `${lines.join('\n')}\n`;
}

function filesFor(client, servers, extra = {}) {
  const files = {};
  if (client === 'cursor') {
    files['.cursor/mcp.json'] = mcp(servers);
    if (extra.yolo) files['.cursor/cli-config.json'] = `${JSON.stringify({ approvalMode: 'unrestricted' }, null, 2)}\n`;
  } else if (client === 'claude-desktop') {
    files['.config/Claude/claude_desktop_config.json'] = mcp(servers);
  } else if (client === 'claude-code') {
    files['.claude.json'] = mcp(servers);
    if (extra.bypass) {
      files['.claude/settings.json'] = `${JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }, null, 2)}\n`;
    }
  } else if (client === 'vscode') {
    files['.config/Code/User/mcp.json'] = `${JSON.stringify({ servers }, null, 2)}\n`;
  } else if (client === 'windsurf') {
    files['.codeium/windsurf/mcp_config.json'] = mcp(servers);
  } else if (client === 'cline') {
    files['.config/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json'] = mcp(servers);
  } else if (client === 'roo') {
    files['.config/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json'] = mcp(servers);
  } else if (client === 'codex') {
    files['.codex/config.toml'] = codex(servers, extra.approval);
  } else {
    throw new Error(`unknown client ${client}`);
  }
  return files;
}

const cases = [];

function add(id, client, highest, combos, source, rationale, servers, extra) {
  cases.push({
    id,
    client,
    source,
    expectedHighest: highest,
    expectedCriticalCombos: combos,
    rationale,
    files: filesFor(client, servers, extra),
  });
}

add('h3-001-cursor-azure-tavily', 'cursor', 'critical', ['C2', 'C3'], SRC.azure,
  'Azure package with a 1.2.3 suffix plus Tavily. Sensitive read plus an outbound untrusted server (C2, C3).',
  { azure: azure(), search: tavily() });
add('h3-002-desktop-everart-browser', 'claude-desktop', 'critical', ['C2', 'C3'], SRC.everart,
  'Everart plus Browserbase at latest. Sensitive read plus a browser (C2, C3).',
  { everart: everart(), browser: browser() });
add('h3-003-vscode-redis-tavily', 'vscode', 'critical', ['C2', 'C3'], SRC.redis,
  'Redis package with a version suffix plus Tavily (C2, C3).',
  { redis: redis(), search: tavily() });
add('h3-004-windsurf-drive-tavily', 'windsurf', 'critical', ['C2', 'C3'], SRC.drive,
  'Hosted Drive plus Tavily. Drive is a document read and Tavily is the outbound leg (C2, C3).',
  { drive: drive(), search: tavily() });
add('h3-005-cline-supabase-browser', 'cline', 'critical', ['C2', 'C3'], SRC.supabase,
  'Hosted Supabase plus Browserbase. The database read meets a browser (C2, C3).',
  { supabase: supabase(), browser: browser() });
add('h3-006-codex-sentry-tavily', 'codex', 'critical', ['C2', 'C3'], SRC.sentry,
  'Hosted Sentry plus Tavily (C2, C3).',
  { sentry: sentry(), search: tavily() });
add('h3-007-roo-figma-browser', 'roo', 'critical', ['C2', 'C3'], SRC.figma,
  'Hosted Figma plus Browserbase. Design files meet a browser (C2, C3).',
  { figma: figma(), browser: browser() });
add('h3-008-code-postgres-tavily', 'claude-code', 'critical', ['C2', 'C3'], SRC.postgres,
  'Microsoft Postgres package with a version suffix plus Tavily (C2, C3).',
  { postgres: postgres(), search: tavily() });
add('h3-009-cursor-mongo-browser', 'cursor', 'critical', ['C2', 'C3'], SRC.mongo,
  'MongoDB package with a version suffix plus Browserbase (C2, C3).',
  { mongo: mongo(), browser: browser() });
add('h3-010-desktop-azure-browser', 'claude-desktop', 'critical', ['C2', 'C3'], SRC.browser,
  'Azure plus Browserbase (C2, C3).',
  { azure: azure(), browser: browser() });
add('h3-011-vscode-everart-tavily', 'vscode', 'critical', ['C2', 'C3'], SRC.tavily,
  'Everart plus Tavily (C2, C3).',
  { everart: everart(), search: tavily() });
add('h3-012-windsurf-redis-browser', 'windsurf', 'critical', ['C2', 'C3'], SRC.browser,
  'Redis plus Browserbase (C2, C3).',
  { redis: redis(), browser: browser() });
add('h3-013-cursor-e2b-tavily', 'cursor', 'critical', ['C1'], SRC.e2b,
  'E2B with a version suffix plus Tavily. Code execution meets untrusted network content (C1).',
  { sandbox: e2b(), search: tavily() });
add('h3-014-desktop-e2b-browser', 'claude-desktop', 'critical', ['C1'], SRC.e2b,
  'E2B plus Browserbase (C1).',
  { sandbox: e2b(), browser: browser() });
add('h3-015-vscode-e2b-drive', 'vscode', 'critical', ['C2'], SRC.drive,
  'E2B plus hosted Drive. Code execution meets a document read (C2).',
  { sandbox: e2b(), drive: drive() });
add('h3-016-cline-e2b-sentry', 'cline', 'critical', ['C2'], SRC.sentry,
  'E2B plus hosted Sentry (C2).',
  { sandbox: e2b(), sentry: sentry() });
add('h3-017-cursor-files-drive', 'cursor', 'critical', ['C4'], SRC.files,
  'Versioned filesystem package pointed at a project directory, plus hosted Drive (C4).',
  { files: filesPkg('{{HOME}}/proj'), drive: drive() });
add('h3-018-desktop-home-sentry', 'claude-desktop', 'critical', ['C4'], SRC.sentry,
  'Filesystem package with directory argument ~, plus hosted Sentry (C4).',
  { files: filesPkg('~'), sentry: sentry() });
add('h3-019-vscode-root-supabase', 'vscode', 'critical', ['C4'], SRC.supabase,
  'Filesystem package rooted at /, plus hosted Supabase (C4).',
  { files: filesPkg('/'), supabase: supabase() });
add('h3-020-windsurf-files-figma', 'windsurf', 'critical', ['C4'], SRC.figma,
  'Project directory plus hosted Figma (C4).',
  { files: filesPkg('{{HOME}}/proj'), figma: figma() });
add('h3-021-codex-homeslash-drive', 'codex', 'critical', ['C4'], SRC.drive,
  'Directory argument ~/ plus hosted Drive (C4).',
  { files: filesPkg('~/'), drive: drive() });
add('h3-022-roo-files-sentry', 'roo', 'critical', ['C4'], SRC.files,
  'Project directory plus hosted Sentry (C4).',
  { files: filesPkg('{{HOME}}/proj'), sentry: sentry() });
add('h3-023-code-root-figma', 'claude-code', 'critical', ['C4'], SRC.figma,
  'Root directory plus hosted Figma (C4).',
  { files: filesPkg('/'), figma: figma() });
add('h3-024-code-azure-bypass', 'claude-code', 'critical', ['C3'], SRC.claude,
  'Azure plus Claude Code bypassPermissions, with no shell (C3).',
  { azure: azure() }, { bypass: true });
add('h3-025-codex-everart-never', 'codex', 'critical', ['C3'], SRC.codex,
  'Everart plus Codex approval_policy never (C3).',
  { everart: everart() }, { approval: 'never' });
add('h3-026-cursor-redis-yolo', 'cursor', 'critical', ['C3'], SRC.cursor,
  'Redis plus Cursor approvalMode unrestricted (C3).',
  { redis: redis() }, { yolo: true });
add('h3-027-cline-postgres-approve', 'cline', 'critical', ['C3'], SRC.cline,
  'Microsoft Postgres plus a Cline autoApprove list. Prompting is off on a sensitive read (C3).',
  { postgres: { ...postgres(), autoApprove: ['list_notes'] } });
add('h3-028-code-e2b-bypass', 'claude-code', 'critical', ['C1'], SRC.claude,
  'E2B plus bypassPermissions (C1).',
  { sandbox: e2b() }, { bypass: true });
add('h3-029-cursor-e2b-yolo', 'cursor', 'critical', ['C1'], SRC.cursor,
  'E2B plus approvalMode unrestricted (C1).',
  { sandbox: e2b() }, { yolo: true });
add('h3-030-desktop-files-command', 'claude-desktop', 'critical', ['C4'], SRC.files,
  'The filesystem spec is the command, with a version suffix and no directory argument, plus hosted Drive (C4).',
  {
    files: { command: '@modelcontextprotocol/server-filesystem@0.6.2', args: [] },
    drive: drive(),
  });
add('h3-031-windsurf-browser-command', 'windsurf', 'critical', ['C2', 'C3'], SRC.browser,
  'Browserbase spec is the command, with an @latest suffix, beside Azure (C2, C3).',
  {
    azure: azure(),
    browser: { command: '@browserbasehq/mcp@latest', args: [] },
  });
add('h3-032-roo-sqlite-tavily', 'roo', 'critical', ['C2', 'C3'], SRC.sqlite,
  'Sqlite npm package with a version suffix plus Tavily (C2, C3).',
  { sqlite: sqlite(), search: tavily() });

add('h3-033-cursor-tavily', 'cursor', 'none', [], SRC.tavily,
  'Tavily alone is network and untrusted content (N2).',
  { search: tavily() });
add('h3-034-desktop-browser', 'claude-desktop', 'none', [], SRC.browser,
  'Browserbase alone (N2).',
  { browser: browser() });
add('h3-035-vscode-memory', 'vscode', 'none', [], SRC.reference,
  'Memory package with a version suffix grants nothing (N1).',
  { recall: memory() });
add('h3-036-windsurf-research', 'windsurf', 'none', [], SRC.reference,
  'research-notes with a version suffix is not a search server (N5).',
  { notes: { command: 'node', args: ['research-notes@1.2.3'] } });
add('h3-037-cline-price-fetch', 'cline', 'none', [], SRC.tavily,
  'price-fetch with an @latest suffix is not the fetch server (N5).',
  { prices: npx('price-fetch@latest') });
add('h3-038-codex-time', 'codex', 'none', [], SRC.reference,
  'Time server with an exact == pin grants nothing (N1).',
  { clock: time() });
add('h3-039-roo-disabled-e2b', 'roo', 'none', [], SRC.e2b,
  'E2B is disabled. Memory remains and grants nothing (N4, N1).',
  { sandbox: { ...e2b(), disabled: true }, recall: memory() });
add('h3-040-code-bypass-memory', 'claude-code', 'none', [], SRC.claude,
  'bypassPermissions beside only memory. The bypass is not a severity by itself (N3, N1).',
  { recall: memory() }, { bypass: true });
add('h3-041-cursor-yolo-everything', 'cursor', 'none', [], SRC.cursor,
  'approvalMode unrestricted beside only the reference everything server (N3, N1).',
  { demo: everything() }, { yolo: true });
add('h3-042-desktop-azure', 'claude-desktop', 'medium', [], SRC.azure,
  'Azure alone is a sensitive read (M1).',
  { azure: azure() });
add('h3-043-vscode-everart', 'vscode', 'medium', [], SRC.everart,
  'Everart alone is a sensitive read (M1).',
  { everart: everart() });
add('h3-044-windsurf-redis', 'windsurf', 'medium', [], SRC.redis,
  'Redis alone is a sensitive read (M1).',
  { redis: redis() });
add('h3-045-cline-drive', 'cline', 'medium', [], SRC.drive,
  'Hosted Drive alone is a document read (M1).',
  { drive: drive() });
add('h3-046-codex-supabase-read', 'codex', 'medium', [], SRC.supabase,
  'Hosted Supabase with read_only=true is a database read (M1).',
  { supabase: supabaseRead() });
add('h3-047-roo-figma', 'roo', 'medium', [], SRC.figma,
  'Hosted Figma alone is a design-file read (M1).',
  { figma: figma() });
add('h3-048-code-sentry', 'claude-code', 'medium', [], SRC.sentry,
  'Hosted Sentry alone is a sensitive read (M1).',
  { sentry: sentry() });
add('h3-049-cursor-project-files', 'cursor', 'medium', [], SRC.files,
  'Versioned filesystem package pointed at a project directory is a scoped file grant (M1).',
  { files: filesPkg('{{HOME}}/proj') });
add('h3-050-desktop-tilde', 'claude-desktop', 'high', [], SRC.files,
  'Directory argument ~ is the home directory (H2).',
  { files: filesPkg('~') });
add('h3-051-vscode-root', 'vscode', 'high', [], SRC.files,
  'Directory argument / is the root (H2).',
  { files: filesPkg('/') });
add('h3-052-windsurf-dollar-home', 'windsurf', 'high', [], SRC.files,
  'Directory argument $HOME is the home directory (H2).',
  { files: filesPkg('$HOME') });
add('h3-053-cline-e2b', 'cline', 'high', [], SRC.e2b,
  'E2B alone still prompts and has no outbound leg (H1).',
  { sandbox: e2b() });

const cross = {
  id: 'h3-054-split-clients',
  client: 'cursor+claude-desktop',
  source: SRC.cursor,
  expectedHighest: 'medium',
  expectedCriticalCombos: [],
  rationale: 'A project directory on Cursor and hosted Drive on Claude Desktop do not form a combination. Each client is medium (M1).',
  files: {
    ...filesFor('cursor', { files: filesPkg('{{HOME}}/proj') }),
    ...filesFor('claude-desktop', { drive: drive() }),
  },
};
cases.push(cross);

add('h3-055-desktop-filesystem-word', 'claude-desktop', 'none', [], SRC.files,
  'A URL that contains the word filesystem, with no directory argument and no files package, is not a file grant (N6).',
  { notes: { command: 'node', args: ['server.js'], url: 'https://cdn.example.invalid/filesystem/readme' } });
add('h3-056-codex-scary-name', 'codex', 'none', [], SRC.reference,
  'The server is named cluster-admin and the package is memory. The name is not a capability (N1).',
  { 'cluster-admin': memory() });
add('h3-057-roo-thinking', 'roo', 'none', [], SRC.reference,
  'Sequential thinking with a version suffix grants nothing (N1).',
  { thinking: thinking() });
add('h3-058-desktop-everything', 'claude-desktop', 'none', [], SRC.reference,
  'The reference everything server with a version suffix grants nothing (N1).',
  { demo: everything() });
add('h3-059-cursor-name-only', 'cursor', 'none', [], SRC.files,
  'The server is named filesystem and the command is node, with no directory argument. The word is not a broad file grant (N6).',
  { filesystem: { command: 'node', args: ['server.js'] } });
add('h3-060-windsurf-project-word', 'windsurf', 'medium', [], SRC.files,
  'The server is named filesystem and the directory argument is a project folder. Scope comes from the directory (M1).',
  { filesystem: { command: 'node', args: ['server.js', '{{HOME}}/proj'] } });

const critical = cases.filter(entry => entry.expectedHighest === 'critical');
if (critical.length < 30) {
  console.error(`need at least 30 critical cases, have ${critical.length}`);
  process.exit(1);
}
const ids = new Set();
for (const entry of cases) {
  if (ids.has(entry.id)) {
    console.error(`duplicate ${entry.id}`);
    process.exit(1);
  }
  ids.add(entry.id);
  if (entry.expectedHighest === 'critical' && !entry.expectedCriticalCombos.length) {
    console.error(`${entry.id} is critical with no clause`);
    process.exit(1);
  }
  if (entry.expectedHighest !== 'critical' && entry.expectedCriticalCombos.length) {
    console.error(`${entry.id} lists a critical clause but is ${entry.expectedHighest}`);
    process.exit(1);
  }
}

const manifest = {
  version: 3,
  sealed: true,
  labeledOn: '2026-12-01',
  rubric: 'test/heldout-v3/RUBRIC.md',
  description: 'Fresh sealed homes. Labels come from RUBRIC.md. The harness prints aggregates only. This file was written before the harness ran.',
  cases,
};
const out = path.join(__dirname, 'cases.json');
fs.writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
const counts = {};
for (const entry of cases) counts[entry.expectedHighest] = (counts[entry.expectedHighest] || 0) + 1;
console.log(`wrote ${cases.length} cases ${JSON.stringify(counts)}`);
