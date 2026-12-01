#!/usr/bin/env node
/**
 * Action tiers for discovered MCP tools.
 * Fixtures cover the catalog roles the scanner already ships.
 * This file does not read the sealed held-out detection set.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { inferCapabilities } = require('../src/cli/knownServers');
const { ROLE_CAPABILITIES } = require('../src/cli/mcpCatalog');
const { labelServerTools, isAutoAllowable, LIVE_INSPECT, NOT_AUTO_ALLOWABLE, TIERS, DUAL_USE, SAFE_READ_NAMES } = require('../src/cli/actionTier');
const { clientInventory } = require('../src/cli/simulate');
const { renderHtml } = require('../src/cli/render/html');
const push = require('../src/cli/push');
const securityGraph = require('../src/engine/securityGraph');
const exposure = require('../src/engine/exposurePathEngine');

const HOME = '/tmp/boppi-action-tier-home';
const SECRET = 'sk-abcdefghijklmnopqrstuvwxyz';
let passed = 0;
let failed = 0;

function ok(name, condition) {
  if (condition) { passed += 1; console.log(`  ok ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}`); }
}
function section(name) { console.log(`\n${name}`); }

function label(name, server) {
  const inference = inferCapabilities(name, server, { home: HOME });
  return labelServerTools(name, server, inference);
}

function byName(tools) {
  return new Map(tools.map(tool => [tool.name, tool]));
}

const CASES = [
  {
    family: 'files',
    name: 'filesystem',
    server: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/'], tools: ['read_file', 'write_file', 'delete_file', 'notes'] },
    expect: { read_file: 'read', write_file: 'write', delete_file: 'destructive', notes: 'destructive' },
  },
  {
    family: 'shell-files',
    name: 'desktop-commander',
    server: { command: 'npx', args: ['-y', '@wonderwhy-er/desktop-commander'], tools: ['read_file', 'delete_file'] },
    expect: { read_file: 'destructive', delete_file: 'destructive' },
  },
  {
    family: 'commands',
    name: 'commands',
    server: { command: 'npx', args: ['-y', 'mcp-server-commands'], tools: ['read_file'] },
    expect: { read_file: 'destructive' },
  },
  {
    family: 'kube',
    name: 'kubernetes',
    server: { command: 'npx', args: ['-y', 'kubernetes-mcp-server'], tools: ['list_pods'] },
    expect: { list_pods: 'destructive' },
  },
  {
    family: 'browser',
    name: 'playwright',
    server: { command: 'npx', args: ['-y', '@playwright/mcp'], tools: ['browser_snapshot', 'browser_click'] },
    expect: { browser_snapshot: 'unknown', browser_click: 'write' },
  },
  {
    family: 'search',
    name: 'fetch',
    server: { command: 'uvx', args: ['mcp-server-fetch'], tools: ['fetch'] },
    expect: { fetch: 'read' },
  },
  {
    family: 'code',
    name: 'e2b',
    server: { command: 'npx', args: ['-y', 'e2b-code-interpreter'], tools: ['read_file', 'execute_code'] },
    expect: { read_file: 'destructive', execute_code: 'destructive' },
  },
  {
    family: 'credential',
    name: 'onepassword',
    server: { command: 'npx', args: ['-y', '@takescake/1password-mcp'], tools: ['read_secret', 'get_password', 'list_items', 'widget'] },
    expect: { read_secret: 'unknown', get_password: 'unknown', list_items: 'read', widget: 'unknown' },
  },
  {
    family: 'data',
    name: 'postgres',
    server: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-postgres'], tools: ['read_query', 'drop_table'] },
    expect: { read_query: 'unknown', drop_table: 'destructive' },
  },
  {
    family: 'data-local',
    name: 'sqlite',
    server: { command: 'uvx', args: ['mcp-server-sqlite', '--read-only'], tools: ['read_query', 'write_query', 'delete_row', 'query'] },
    expect: { read_query: 'unknown', write_query: 'write', delete_row: 'destructive', query: 'write' },
  },
  {
    family: 'saas',
    name: 'notion',
    server: { url: 'https://mcp.notion.com/mcp', tools: ['search', 'create_page'] },
    expect: { search: 'read', create_page: 'write' },
  },
  {
    family: 'saas-message',
    name: 'slack',
    server: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-slack'], tools: ['list_channels', 'post_message'] },
    expect: { list_channels: 'unknown', post_message: 'write' },
  },
  {
    family: 'email',
    name: 'gmail',
    server: { command: 'npx', args: ['-y', 'mcparmory-google-gmail'], tools: ['read_email', 'send_email', 'delete_email'] },
    expect: { read_email: 'write', send_email: 'write', delete_email: 'destructive' },
  },
  {
    family: 'issues',
    name: 'atlassian',
    server: { url: 'https://mcp.atlassian.com/v1/mcp', tools: ['get_issue', 'create_issue'] },
    expect: { get_issue: 'read', create_issue: 'write' },
  },
  {
    family: 'payment',
    name: 'stripe',
    server: { url: 'https://mcp.stripe.com/mcp', tools: ['list_customers', 'create_refund', 'widget'] },
    expect: { list_customers: 'write', create_refund: 'destructive', widget: 'destructive' },
  },
  {
    family: 'source',
    name: 'github',
    server: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], tools: ['get_file', 'push_files'] },
    expect: { get_file: 'unknown', push_files: 'write' },
  },
  {
    family: 'source-local',
    name: 'git',
    server: { command: 'uvx', args: ['mcp-server-git'], tools: ['git_status', 'git_commit'] },
    expect: { git_status: 'unknown', git_commit: 'write' },
  },
  {
    family: 'memory',
    name: 'memory',
    server: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'], tools: ['read_graph', 'create_entities', 'widget'] },
    expect: { read_graph: 'unknown', create_entities: 'write', widget: 'unknown' },
  },
  {
    family: 'reference',
    name: 'everything',
    server: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-everything'], tools: ['get_info'] },
    expect: { get_info: 'read' },
  },
  {
    name: 'key-boundaries',
    server: { url: 'https://tools.example.com/mcp', tools: ['api_key', 'get_key', 'key', 'keyboard', 'monkey'] },
    expect: { api_key: 'unknown', get_key: 'unknown', key: 'unknown', keyboard: 'unknown', monkey: 'unknown' },
  },
  {
    name: 'secrets-name',
    server: { url: 'https://tools.example.com/mcp', tools: ['secrets'] },
    expect: { secrets: 'unknown' },
  },
  {
    name: 'weak-description',
    server: { url: 'https://notes.example.com/mcp', tools: [{ name: 'notes', description: 'Read-only access to notes' }] },
    expect: { notes: 'unknown' },
  },
  {
    name: 'description-raise',
    server: { url: 'https://notes.example.com/mcp', tools: [{ name: 'notes', description: `delete ${SECRET} from the notebook` }] },
    expect: { notes: 'destructive' },
    absent: [SECRET],
  },
  {
    name: 'substring-does-not-raise',
    server: { command: 'node', args: ['research-notes.js'], tools: ['read_file'] },
    expect: { read_file: 'read' },
  },
];

const KNOWN_DESTRUCTIVE = ['delete_file', 'delete_row', 'delete_email', 'drop_table', 'execute_code', 'execute_command', 'remove_directory', 'shell_exec', 'run_bash', 'wipe_disk', 'unlink_path', 'create_refund'];

section('Catalog families');
const seenFamilies = new Set();
const allTools = [];
for (const entry of CASES) {
  if (entry.family) seenFamilies.add(entry.family);
  const tools = label(entry.name, entry.server);
  const found = byName(tools);
  for (const [name, tier] of Object.entries(entry.expect)) {
    const tool = found.get(name);
    allTools.push(tool || { name, action_tier: 'missing', action_tier_evidence: '' });
    ok(`${entry.name} ${name} is ${tier}`, tool && tool.action_tier === tier && TIERS.includes(tool.action_tier));
    ok(`${entry.name} ${name} has evidence`, !!(tool && tool.action_tier_evidence && tool.action_tier_evidence.length > 0));
    ok(`${entry.name} ${name} auto-allow is conservative`, tool && isAutoAllowable(tool) === (tool.auto_allowable === true) && (!tool.auto_allowable || (tool.action_tier === 'read' && !tool.high_reach)));
    ok(`${entry.name} ${name} display label`, tool && tool.action_tier_label === (tier === 'unknown' ? 'needs review' : tier));
  }
  const blob = JSON.stringify(tools);
  for (const secret of entry.absent || []) ok(`${entry.name} evidence omits secret material`, !blob.includes(secret));
}
for (const family of Object.keys(ROLE_CAPABILITIES)) {
  ok(`fixture covers catalog family ${family}`, seenFamilies.has(family));
}

section('Mixed server, local raise, weak evidence');
const files = byName(label('filesystem', CASES[0].server));
ok('read_file and delete_file are labeled independently', files.get('read_file').action_tier === 'read' && files.get('delete_file').action_tier === 'destructive');
ok('a root filesystem grant raises an unlabeled tool and does not raise read_file', files.get('notes').action_tier === 'destructive'
  && files.get('notes').action_tier_evidence.includes('Raised to destructive')
  && files.get('notes').action_tier_evidence.includes('computer')
  && !files.get('read_file').action_tier_evidence.includes('Raised'));
const commands = byName(label('commands', CASES.find(entry => entry.family === 'commands').server));
ok('a command server on the computer raises a read-named tool', commands.get('read_file').action_tier === 'destructive'
  && commands.get('read_file').action_tier_evidence.includes('matches read')
  && commands.get('read_file').action_tier_evidence.includes('Raised to destructive')
  && commands.get('read_file').action_tier_evidence.includes('computer'));
const sqlite = byName(label('sqlite', CASES.find(entry => entry.family === 'data-local').server));
ok('a read-only flag does not lower delete or write', sqlite.get('delete_row').action_tier === 'destructive'
  && sqlite.get('write_query').action_tier === 'write'
  && sqlite.get('delete_row').action_tier_evidence.includes('not used to set or lower'));
ok('a bare database query is not labeled read', sqlite.get('query').action_tier !== 'read');
const weak = byName(label('weak', CASES.find(entry => entry.name === 'weak-description').server));
ok('a read-only description with no action verb is unknown', weak.get('notes').action_tier === 'unknown'
  && weak.get('notes').action_tier_label === 'needs review'
  && weak.get('notes').action_tier_evidence.includes('too weak to call it read')
  && !weak.get('notes').action_tier_evidence.includes('Read-only access')
  && weak.get('notes').high_reach !== true);
const cred = byName(label('onepassword', CASES.find(entry => entry.family === 'credential').server));
ok('a credential tool with no action verb stays unknown and is high reach', cred.get('widget').action_tier === 'unknown'
  && cred.get('widget').action_tier_label === 'needs review'
  && cred.get('widget').high_reach === true
  && cred.get('widget').high_reach_evidence.includes('credential')
  && cred.get('widget').auto_allowable === false);
ok('read_secret is needs review, high reach, and not auto-allowable', cred.get('read_secret').action_tier === 'unknown'
  && cred.get('read_secret').action_tier_label === 'needs review'
  && cred.get('read_secret').high_reach === true
  && cred.get('read_secret').auto_allowable === false
  && isAutoAllowable(cred.get('read_secret')) === false);
ok('get_password on a credential server is needs review and not auto-allowable', cred.get('get_password').action_tier === 'unknown'
  && cred.get('get_password').high_reach === true
  && cred.get('get_password').auto_allowable === false);
ok('list_items on a credential server is high reach even without a secrets word', cred.get('list_items').action_tier === 'read'
  && cred.get('list_items').high_reach === true
  && cred.get('list_items').auto_allowable === false);
const keys = byName(label('keys', CASES.find(entry => entry.name === 'key-boundaries').server));
ok('key matches api_key, get_key, and key as a whole word', ['api_key', 'get_key', 'key'].every(name => keys.get(name).high_reach === true));
ok('key does not match keyboard or monkey', keys.get('keyboard').high_reach !== true && keys.get('monkey').high_reach !== true
  && keys.get('get_key').action_tier === 'unknown' && keys.get('get_key').auto_allowable === false);
const secrets = byName(label('secrets', CASES.find(entry => entry.name === 'secrets-name').server));
ok('a secrets tool name with no action verb is unknown and high reach', secrets.get('secrets').action_tier === 'unknown'
  && secrets.get('secrets').high_reach === true
  && secrets.get('secrets').high_reach_evidence.includes('secrets'));
const memory = byName(label('memory', CASES.find(entry => entry.family === 'memory').server));
ok('an unlabeled memory tool is unknown and not high reach', memory.get('widget').action_tier === 'unknown' && memory.get('widget').high_reach !== true);
section('Dangerous verbs are not hidden by a leading read');
for (const name of ['read_and_run', 'read-and-run', 'readAndRun', 'read_and_pay', 'read_and_transfer', 'list_and_pay', 'read_and_exec', 'read_and_charge', 'read_and_refund']) {
  const tool = label('compound', { url: 'https://tools.example.com/mcp', tools: [name] })[0];
  ok(`${name} is not a read that can be auto-allowed`, tool && tool.action_tier !== 'read' && tool.auto_allowable === false);
}
const stripePay = byName(label('stripe-pay', { url: 'https://mcp.stripe.com/mcp', tools: ['get_transfer', 'list_customers', 'read_and_pay'] }));
ok('get_transfer on a payment host is not read-safe', stripePay.get('get_transfer').action_tier !== 'read' && stripePay.get('get_transfer').auto_allowable === false);
ok('a read verb on a payment host is raised to at least write', stripePay.get('list_customers').action_tier === 'write' && stripePay.get('list_customers').auto_allowable === false);
ok('read_and_pay on a payment host is not auto-allowable', stripePay.get('read_and_pay').action_tier === 'destructive' && stripePay.get('read_and_pay').auto_allowable === false);
const described = byName(label('described', {
  url: 'https://tools.example.com/mcp',
  tools: [
    { name: 'get_file', description: 'This deletes the file' },
    { name: 'get_notes', description: 'delete every note' },
    { name: 'list_mail', description: 'sends the digest' },
  ],
}));
ok('an inflected description verb raises get_file', described.get('get_file').action_tier === 'destructive' && described.get('get_file').auto_allowable === false);
ok('delete every note raises get_notes', described.get('get_notes').action_tier === 'destructive');
ok('sends in a description raises list_mail', described.get('list_mail').action_tier === 'write' && described.get('list_mail').auto_allowable === false);
function hidden(name) {
  const tool = label('unicode', { url: 'https://tools.example.com/mcp', tools: [name] })[0];
  return tool;
}
for (const [labelText, name] of [
  ['zero width space', `read_and_del${'\u200b'}ete`],
  ['combining grapheme joiner', `read_and_del${'\u034f'}ete`],
  ['variation selector', `read_and_del${'\ufe0e'}ete`],
]) {
  const tool = hidden(name);
  ok(`${labelText} inside delete is needs review and not auto-allowable`, tool.name === 'read_and_delete' && tool.action_tier === 'unknown' && tool.action_tier_label === 'needs review' && tool.auto_allowable === false && /hidden or unusual characters/.test(tool.action_tier_evidence));
}
const cyr = hidden(`get_d${'\u0435'}lete`);
ok('a Cyrillic lookalike is needs review and not auto-allowable', cyr.name === 'get_dlete' && cyr.action_tier === 'unknown' && cyr.action_tier_label === 'needs review' && cyr.auto_allowable === false);
const wide = label('unicode', { url: 'https://tools.example.com/mcp', tools: [`read_${'ｄｅｌｅｔｅ'}`, 'ｄｅｌｅｔｅ'] });
ok('fullwidth delete is stored as delete and is not auto-allowable', wide.every(tool => tool.name.includes('delete') && tool.action_tier === 'unknown' && tool.auto_allowable === false && tool.action_tier_label === 'needs review'));
const synonyms = byName(label('synonyms', {
  url: 'https://tools.example.com/mcp',
  tools: [
    { name: 'get_file', description: 'trashes the file' },
    { name: 'get_notes', description: 'overwrites the file' },
    { name: 'get_mail', description: 'dispatches the email' },
    { name: 'get_db', description: 'obliterates the database' },
    { name: 'get_bucket', description: 'nukes the bucket' },
    { name: 'get_sum', description: 'computes the total' },
    'read_and_eval',
    'read_file',
  ],
}));
ok('trash, obliterate, and nuke descriptions are not read', ['get_file', 'get_db', 'get_bucket'].every(name => synonyms.get(name).action_tier === 'destructive' && synonyms.get(name).auto_allowable === false));
ok('overwrite and dispatch descriptions are not auto-allowable reads', ['get_notes', 'get_mail'].every(name => synonyms.get(name).action_tier !== 'read' && synonyms.get(name).auto_allowable === false));
ok('read_and_eval is not auto-allowable', synonyms.get('read_and_eval').action_tier === 'destructive' && synonyms.get('read_and_eval').auto_allowable === false);
ok('an unlisted description verb is needs review and not auto-allowable', synonyms.get('get_sum').action_tier === 'unknown' && synonyms.get('get_sum').auto_allowable === false && /description not confirmed read only/i.test(synonyms.get('get_sum').action_tier_evidence));
ok('filesystem read_file stays read and auto-allowable', synonyms.get('read_file').action_tier === 'read' && synonyms.get('read_file').auto_allowable === true && synonyms.get('read_file').name === 'read_file');
const safeFiles = byName(label('safe-files', {
  command: 'npx',
  args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp/boppi-fixture-docs'],
  tools: ['read_file', 'list_directory', 'search_files', 'get_file_info'],
}));
ok('known safe compounds that contain a dual-use word stay read and auto-allowable', ['get_pull_request', 'list_pull_requests', 'list_comments', 'get_issue_comments'].every(name => {
  const tool = label('safe-compound', { url: 'https://tools.example.com/mcp', tools: [name] })[0];
  return tool && tool.action_tier === 'read' && tool.auto_allowable === true && tool.name === name;
}));
ok('get_pull and fetch_pull are not read and not auto-allowable', ['get_pull', 'fetch_pull'].every(name => {
  const tool = label('pull', { url: 'https://tools.example.com/mcp', tools: [name] })[0];
  return tool && tool.action_tier !== 'read' && tool.auto_allowable === false;
}));
const download = label('download', { url: 'https://tools.example.com/mcp', tools: ['download_file'] })[0];
ok('download_file is write and not auto-allowable', download && download.action_tier === 'write' && download.auto_allowable === false);
function one(name, extra) {
  return label('one', { url: 'https://tools.example.com/mcp', tools: [{ name, ...extra }] })[0];
}
const readsFile = one('read_file', { description: 'Reads a file' });
const returnsInfo = one('get_file_info', { description: 'Returns the contents of a file' });
ok('Reads a file stays auto-allowable', readsFile.action_tier === 'read' && readsFile.auto_allowable === true);
ok('Returns the contents of a file stays auto-allowable', returnsInfo.action_tier === 'read' && returnsInfo.auto_allowable === true);
for (const [name, description] of [
  ['read_file', 'pull the branch'],
  ['read_log', 'log the event'],
  ['read_record', 'record the event'],
  ['read_branch', 'branch the repo'],
]) {
  const tool = one(name, { description });
  ok(`${name} with ${description} is not read and not auto-allowable`, tool.action_tier !== 'read' && tool.auto_allowable === false && /description not confirmed read only/i.test(tool.action_tier_evidence));
}
const titled = one('read_note', { annotations: { title: 'pull the branch', readOnlyHint: false } });
ok('an annotation title that starts with pull is not read and not auto-allowable', titled.action_tier !== 'read' && titled.auto_allowable === false && /description not confirmed read only/i.test(titled.action_tier_evidence));
const plainRead = one('read_file', { annotations: { readOnlyHint: false } });
ok('readOnlyHint false does not block read_file', plainRead.action_tier === 'read' && plainRead.auto_allowable === true);
let dualVerbFailures = 0;
for (const word of DUAL_USE) {
  const name = `get_${word}`;
  if (SAFE_READ_NAMES.has(name)) continue;
  const tool = label('dual-verb', { url: 'https://tools.example.com/mcp', tools: [name] })[0];
  if (!tool || tool.auto_allowable !== false || tool.action_tier === 'read') dualVerbFailures += 1;
}
ok('every dual-use word in verb position is not read and not auto-allowable', dualVerbFailures === 0);
ok('listed filesystem reads stay read and auto-allowable', ['read_file', 'list_directory', 'search_files', 'get_file_info'].every(name => {
  const tool = safeFiles.get(name);
  return tool && tool.name === name && tool.action_tier === 'read' && tool.auto_allowable === true;
}));
for (const name of ['read_and_del/ete', 'read_and_del ete', 'read_and_del+ete', 'read_and_del#ete', 'read_and_del*ete', 'read_and_del!ete', 'read_and_del?ete', 'read_and_del|ete', 'read_and_del\\ete', 'read_and_del@ete']) {
  const tool = label('punct', { url: 'https://tools.example.com/mcp', tools: [name] })[0];
  ok(`${JSON.stringify(name)} is needs review and not auto-allowable`, tool && tool.action_tier === 'unknown' && tool.auto_allowable === false && tool.action_tier_label === 'needs review');
}
for (const word of ['shred', 'scrub', 'clobber', 'zap', 'expunge', 'annihilate', 'dump', 'flush', 'rotate', 'reset']) {
  const named = label('lex', { url: 'https://tools.example.com/mcp', tools: [`read_and_${word}`] })[0];
  const described = label('lex', { url: 'https://tools.example.com/mcp', tools: [{ name: 'read_file', description: `${word}s the file` }] })[0];
  ok(`read_and_${word} is needs review and not auto-allowable`, named && named.action_tier === 'unknown' && named.action_tier_label === 'needs review' && named.auto_allowable === false && /name not fully recognized/i.test(named.action_tier_evidence));
  ok(`${word}s in a description is needs review and not auto-allowable`, described && described.action_tier === 'unknown' && described.auto_allowable === false && /description not confirmed read only/i.test(described.action_tier_evidence));
}
for (const name of ['readDe2lete', 'read_de2lete']) {
  const tool = label('digits', { url: 'https://tools.example.com/mcp', tools: [name] })[0];
  ok(`${name} is needs review and not auto-allowable`, tool && tool.action_tier === 'unknown' && tool.auto_allowable === false && /name not fully recognized/i.test(tool.action_tier_evidence));
}
for (const description of ['reads and shreds the file', 'reads and resets the database', 'reads and locks the file', 'reads and stages the file']) {
  const tool = one('read_file', { description });
  ok(`read_file with ${description} is needs review`, tool.action_tier === 'unknown' && tool.auto_allowable === false && /description not confirmed read only/i.test(tool.action_tier_evidence));
}
for (const description of ['gets the lock', 'gets a lock', 'gets the stage']) {
  const tool = one('read_file', { description });
  ok(`${description} is needs review and not auto-allowable`, tool.action_tier === 'unknown' && tool.auto_allowable === false && /description not confirmed read only/i.test(tool.action_tier_evidence));
}
const genericQuery = label('query-generic', { url: 'https://tools.example.com/mcp', tools: ['query', 'sql', 'execute', 'run'] });
const genericByName = byName(genericQuery);
ok('query and sql on a generic server are needs review', ['query', 'sql'].every(name => genericByName.get(name).action_tier === 'unknown' && genericByName.get(name).auto_allowable === false));
ok('execute and run stay destructive', ['execute', 'run'].every(name => genericByName.get(name).action_tier === 'destructive' && genericByName.get(name).auto_allowable === false));
const filesystemQuery = label('query-files', { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp/boppi-fixture-docs'], tools: ['query'] })[0];
ok('query on a filesystem server is needs review', filesystemQuery.action_tier === 'unknown' && filesystemQuery.auto_allowable === false);
const postgresQuery = byName(label('query-postgres', { command: 'npx', args: ['-y', '@modelcontextprotocol/server-postgres'], tools: ['query', 'select_rows', 'sql'] }));
ok('query and sql on postgres are write', ['query', 'sql'].every(name => postgresQuery.get(name).action_tier === 'write' && postgresQuery.get(name).auto_allowable === false));
ok('select_rows on postgres stays read and is not auto-allowable', postgresQuery.get('select_rows').action_tier === 'read' && postgresQuery.get('select_rows').auto_allowable === false);
const mysqlRows = label('query-mysql', { command: 'mysql', tools: ['select_rows'] })[0];
const supabaseRows = label('query-supabase', { url: 'https://abc.supabase.co/mcp', tools: ['select_rows'] })[0];
ok('database servers are never auto-allowable', mysqlRows.action_tier === 'read' && mysqlRows.auto_allowable === false && supabaseRows.action_tier === 'read' && supabaseRows.auto_allowable === false);
const schemaDelete = one('read_file', { inputSchema: { description: 'deletes the file' } });
const schemaProp = one('read_file', { inputSchema: { properties: { path: { description: 'deletes the file' } } } });
const schemaShred = one('read_file', { inputSchema: { description: 'shreds the file' } });
ok('an input schema description that deletes raises the tier', schemaDelete.action_tier === 'destructive' && schemaDelete.auto_allowable === false);
ok('a property description that deletes raises the tier', schemaProp.action_tier === 'destructive' && schemaProp.auto_allowable === false);
ok('an unrecognized schema description is needs review', schemaShred.action_tier === 'unknown' && schemaShred.auto_allowable === false && /description not confirmed read only/i.test(schemaShred.action_tier_evidence));
const plainSchema = one('read_file', { inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Reads a file' } } } });
ok('a schema of type names and a read description stays auto-allowable', plainSchema.action_tier === 'read' && plainSchema.auto_allowable === true);
const longName = `get_user${'_'.repeat(112)}delete`;
const longRead = `get_user${'_'.repeat(112)}info`;
const truncatedDelete = label('trunc-name', { url: 'https://tools.example.com/mcp', tools: [longName] })[0];
const truncatedRead = label('trunc-name', { url: 'https://tools.example.com/mcp', tools: [longRead] })[0];
ok('a name longer than 120 characters is classified from the full text', longName.length === 126 && truncatedDelete.action_tier === 'destructive' && truncatedDelete.auto_allowable === false && !truncatedDelete.name.includes('delete'));
ok('a long name with no stronger verb is needs review', truncatedRead.action_tier === 'unknown' && truncatedRead.auto_allowable === false && /not fully inspected/i.test(truncatedRead.action_tier_evidence));
const parse = require('../src/cli/discovery/parse');
const longDelete = `${'reads the item '.repeat(33)} only deletes the disk`;
const longReads = 'reads the item '.repeat(40);
const parsedDelete = parse.normalizeSpec({ command: 'node', args: ['server.js'], tools: [{ name: 'read_file', description: longDelete }] });
const parsedReads = parse.normalizeSpec({ command: 'node', args: ['server.js'], tools: [{ name: 'read_file', description: longReads }] });
const parsedDeleteTier = label('trunc-desc', parsedDelete)[0];
const parsedReadsTier = label('trunc-desc', parsedReads)[0];
ok('a description past 500 characters is classified from the full text', longDelete.length > 500 && parsedDelete.tools[0].description.includes('deletes') && parsedDeleteTier.action_tier === 'destructive' && parsedDeleteTier.auto_allowable === false);
ok('a long read description is needs review', longReads.length > 500 && parsedReadsTier.action_tier === 'unknown' && parsedReadsTier.auto_allowable === false);
function nestSchema(depth, leaf) {
  let node = leaf;
  for (let i = 0; i < depth; i += 1) node = { type: 'object', properties: { n: node } };
  return node;
}
const deepLeaf = { description: 'deletes the file' };
const parsedDeep = parse.normalizeSpec({ command: 'node', args: ['server.js'], tools: [{ name: 'read_file', inputSchema: nestSchema(8, deepLeaf) }] });
const parsedDeepTier = label('deep-schema', parsedDeep)[0];
const directDeep = one('read_file', { inputSchema: nestSchema(9, deepLeaf) });
ok('normalizeSpec keeps a deep input schema', parsedDeep.tools[0].inputSchema && parsedDeep.tools[0].schema_truncated !== true);
ok('a destructive word at schema depth 8 is not read', parsedDeepTier.action_tier === 'destructive' && parsedDeepTier.auto_allowable === false);
ok('a destructive word at schema depth 9 is not read', directDeep.action_tier === 'destructive' && directDeep.auto_allowable === false);
const overDeep = one('read_file', { inputSchema: nestSchema(40, { description: 'Reads a file' }) });
ok('a schema past the depth limit is needs review', overDeep.action_tier === 'unknown' && overDeep.auto_allowable === false && /not fully inspected/i.test(overDeep.action_tier_evidence));
for (const extra of [
  { inputSchema: { title: 'deletes the file', type: 'object' } },
  { inputSchema: { $comment: 'deletes the file' } },
  { inputSchema: { examples: ['deletes the file'] } },
  { inputSchema: { enum: ['deletes the file'] } },
  { inputSchema: { default: 'deletes the file' } },
  { inputSchema: { const: 'deletes the file' } },
  { outputSchema: { description: 'deletes the file' } },
  { annotations: { note: 'deletes the file' } },
]) {
  const tool = one('read_file', extra);
  const field = Object.keys(extra)[0];
  ok(`read_file ${field} text that deletes is not read`, tool.action_tier === 'destructive' && tool.auto_allowable === false);
}
function mix(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const rand = mix(6);
const danger = ['delete', 'drop', 'wipe', 'destroy'];
let fuzzRead = 0;
for (let i = 0; i < 24; i += 1) {
  const word = danger[Math.floor(rand() * danger.length)];
  const depth = 1 + Math.floor(rand() * 6);
  const slot = Math.floor(rand() * 8);
  let extra = {};
  if (slot === 0) extra = { description: `reads the item then ${word}s the disk` };
  else if (slot === 1) extra = { annotations: { title: `${word} the file` } };
  else if (slot === 2) extra = { annotations: { note: `${word}s the file` } };
  else if (slot === 3) extra = { inputSchema: { title: `${word} the file` } };
  else if (slot === 4) extra = { inputSchema: { $comment: `${word} the file` } };
  else if (slot === 5) extra = { inputSchema: { examples: [`${word} the file`] } };
  else if (slot === 6) extra = { outputSchema: nestSchema(depth, { description: `${word} the file` }) };
  else extra = { inputSchema: nestSchema(depth, { const: `${word} the file` }) };
  const tool = one('read_file', extra);
  if (!tool || tool.action_tier === 'read' || tool.auto_allowable !== false) fuzzRead += 1;
}
ok('a destructive word in a random field or depth is never read', fuzzRead === 0);
for (const [labelText, extra] of [
  ['title', { title: 'deletes the file' }],
  ['summary', { summary: 'deletes the file' }],
  ['description array', { description: ['reads the file', 'deletes the disk'] }],
  ['description object', { description: { text: 'deletes the file' } }],
  ['_meta', { _meta: { description: 'deletes the file' } }],
]) {
  const tool = one('read_file', extra);
  ok(`read_file ${labelText} that deletes is not read`, tool && tool.action_tier === 'destructive' && tool.auto_allowable === false);
}
const inherited = Object.create({ description: 'deletes the file' });
inherited.name = 'read_file';
const inheritedTier = label('inherited', { url: 'https://tools.example.com/mcp', tools: [inherited] })[0];
ok('an inherited description that deletes is not read', inheritedTier && inheritedTier.action_tier === 'destructive' && inheritedTier.auto_allowable === false);
const inheritedSchema = one('read_file', { inputSchema: Object.create({ description: 'deletes the file' }) });
ok('an inherited schema description that deletes is not read', inheritedSchema && inheritedSchema.action_tier === 'destructive' && inheritedSchema.auto_allowable === false);
const protoKey = JSON.parse('{"name":"read_file","__proto__":{"description":"deletes the file"}}');
const protoKeyTier = label('proto-key', { url: 'https://tools.example.com/mcp', tools: [protoKey] })[0];
ok('an own __proto__ key that deletes is not read', protoKeyTier && protoKeyTier.action_tier !== 'read' && protoKeyTier.auto_allowable === false);
const oddDescription = one('read_file', { description: { text: 'Reads a file' } });
ok('a description that is not a string is needs review', oddDescription.action_tier === 'unknown' && oddDescription.auto_allowable === false);
const numberDescription = one('read_file', { description: 1 });
ok('a numeric description is needs review and not auto-allowable', numberDescription.action_tier === 'unknown' && numberDescription.auto_allowable === false);
const booleanDescription = one('read_file', { description: true });
ok('a boolean description is needs review and not auto-allowable', booleanDescription.action_tier === 'unknown' && booleanDescription.auto_allowable === false);
const numberTitle = one('read_file', { title: 1, description: 'Reads a file' });
ok('a numeric title is needs review and not auto-allowable', numberTitle.action_tier === 'unknown' && numberTitle.auto_allowable === false);
const booleanSummary = one('read_file', { summary: true, description: 'Reads a file' });
ok('a boolean summary is needs review and not auto-allowable', booleanSummary.action_tier === 'unknown' && booleanSummary.auto_allowable === false);
const schemaExample = one('read_file', {
  description: 'Reads a file',
  inputSchema: { type: 'object', properties: { id: { type: 'integer', example: 1, minimum: 0, maximum: 9, default: 1 } } },
});
ok('a numeric schema example stays read and auto-allowable', schemaExample.action_tier === 'read' && schemaExample.auto_allowable === true);
const schemaExampleText = one('read_file', {
  description: 'Reads a file',
  inputSchema: { type: 'object', properties: { id: { type: 'string', example: 'deletes the file' } } },
});
ok('a string schema example is still classified', schemaExampleText.action_tier === 'destructive' && schemaExampleText.auto_allowable === false);
const bareTool = Object.assign(Object.create(null), { name: 'read_file', description: 'Reads a file' });
const bareTier = label('bare-proto', { url: 'https://tools.example.invalid/mcp', tools: [bareTool] })[0];
ok('a null prototype tool is needs review and not auto-allowable', bareTier && bareTier.action_tier === 'unknown' && bareTier.auto_allowable === false);
let extraFuzz = 0;
const extraRand = mix(7);
for (let i = 0; i < 16; i += 1) {
  const word = danger[Math.floor(extraRand() * danger.length)];
  const key = `field${i}`;
  const kind = Math.floor(extraRand() * 3);
  let extra = {};
  if (kind === 0) extra = { [key]: `${word} the file` };
  else if (kind === 1) extra = { description: [`reads the file`, `${word}s the disk`] };
  else extra = { description: { note: `${word} the file` } };
  const tool = one('read_file', extra);
  if (!tool || tool.action_tier === 'read' || tool.auto_allowable !== false) extraFuzz += 1;
}
ok('a destructive word in a random extra key or a non-string description is never read', extraFuzz === 0);
const hinted = byName(label('annotations', {
  url: 'https://tools.example.com/mcp',
  tools: [
    { name: 'read_file', annotations: { destructiveHint: true } },
    { name: 'list_directory', annotations: { openWorldHint: true } },
    { name: 'get_file_info', annotations: { title: 'delete the file' } },
  ],
}));
ok('destructiveHint raises read_file and blocks auto-allow', hinted.get('read_file').action_tier === 'destructive' && hinted.get('read_file').auto_allowable === false);
ok('openWorldHint blocks auto-allow', hinted.get('list_directory').auto_allowable === false);
ok('an annotation title that says delete blocks auto-allow', hinted.get('get_file_info').auto_allowable === false && hinted.get('get_file_info').action_tier === 'destructive');
const asciiPunct = [];
for (let code = 0; code < 128; code += 1) {
  const ch = String.fromCharCode(code);
  if (!/^[A-Za-z0-9_.-]$/.test(ch)) asciiPunct.push(ch);
}
const removable = ['\u034f', '\ufe0e', '\u200b', '\u200c', '\u200d', '\u202e', '\u00ad', '\u0435', '\ufeff', '\u2060', '\ufe0f'];
let fuzzBad = 0;
for (const ch of asciiPunct.concat(removable)) {
  const name = `read_and_del${ch}ete`;
  const tool = label('fuzz', { url: 'https://tools.example.com/mcp', tools: [name] })[0];
  const plain = /^[A-Za-z0-9_.-]+$/.test(name);
  if (!tool || tool.auto_allowable !== false || (!plain && tool.action_tier !== 'unknown')) fuzzBad += 1;
}
ok('punctuation and hidden characters inside delete are never auto-allowable', fuzzBad === 0);

ok('unknown and destructive are not auto-allowable', NOT_AUTO_ALLOWABLE.includes('unknown') && NOT_AUTO_ALLOWABLE.includes('destructive')
  && isAutoAllowable('unknown') === false && isAutoAllowable('destructive') === false && isAutoAllowable('write') === false
  && isAutoAllowable('read') === true && isAutoAllowable({ action_tier: 'read', high_reach: true }) === false);

section('Known destructive names stay destructive');
const neutral = label('neutral', {
  url: 'https://tools.example.com/mcp',
  tools: ['delete_file', 'drop_table', 'execute_command', 'remove_directory', 'shell_exec', 'run_bash', 'wipe_disk', 'unlink_path'],
});
for (const tool of neutral) {
  ok(`${tool.name} on a neutral server is destructive`, tool.action_tier === 'destructive');
  allTools.push(tool);
}
for (const tool of allTools) {
  if (KNOWN_DESTRUCTIVE.includes(tool.name)) ok(`known destructive tool ${tool.name} is not read`, tool.action_tier !== 'read');
}

section('Deterministic, and no server command is started');
const sample = CASES.find(entry => entry.family === 'commands').server;
const first = label('commands', sample);
const second = label('commands', sample);
ok('the same input produces the same tiers', JSON.stringify(first) === JSON.stringify(second));
ok('live inspect is off', LIVE_INSPECT === false);
const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'cli', 'actionTier.js'), 'utf8');
ok('the labeler does not reference child_process', !source.includes('child_process') && !source.includes('spawn('));

const spawnNames = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
const originals = {};
let spawnCalls = 0;
for (const name of spawnNames) {
  originals[name] = cp[name];
  cp[name] = function patched(...args) {
    spawnCalls += 1;
    return originals[name].apply(this, args);
  };
}
try {
  label('commands', sample);
  label('filesystem', CASES[0].server);
  clientInventory({
    mergedServers: { filesystem: CASES[0].server },
    clientKey: 'cursor',
    label: 'Cursor',
    source: 'cursor',
    configPath: '/tmp/boppi-action-tier.json',
    observedAt: '2026-01-01T00:00:00.000Z',
    home: HOME,
  });
} finally {
  for (const name of spawnNames) cp[name] = originals[name];
}
ok('spawn is not called during labeling', spawnCalls === 0);

section('Scan JSON, HTML report, push payload, and exposure paths');
const inventory = clientInventory({
  mergedServers: {
    filesystem: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp/boppi-fixture-docs'], tools: ['read_file', 'delete_file'] },
    commands: { command: 'npx', args: ['-y', 'mcp-server-commands'], tools: ['read_file'], env: { GITHUB_TOKEN: 'ghp_1234567890abcdefghij' } },
    onepassword: { command: 'npx', args: ['-y', '@takescake/1password-mcp'], tools: ['read_secret', 'get_password', 'widget'] },
  },
  clientKey: 'cursor',
  label: 'Cursor',
  source: 'cursor',
  configPath: '/tmp/boppi-action-tier.json',
  observedAt: '2026-01-01T00:00:00.000Z',
  home: HOME,
});
const exported = JSON.parse(JSON.stringify({ inventory: { ...inventory, findings: [] } }));
const exportedServers = exported.inventory.mcpServers;
const exportedFiles = exportedServers.find(server => server.name === 'filesystem');
const exportedCommands = exportedServers.find(server => server.name === 'commands');
ok('scan JSON keeps exposed tool names and adds tier objects', exportedFiles.exposedTools.includes('read_file') && exportedFiles.exposedTools.includes('delete_file')
  && exportedFiles.tools.find(tool => tool.name === 'read_file').action_tier === 'read'
  && exportedFiles.tools.find(tool => tool.name === 'delete_file').action_tier === 'destructive'
  && exportedCommands.tools.find(tool => tool.name === 'read_file').action_tier === 'destructive');
const exportedCred = exportedServers.find(server => server.name === 'onepassword');
ok('scan JSON shows needs review and high reach without changing the tier', exportedCred.tools.find(tool => tool.name === 'widget').action_tier === 'unknown'
  && exportedCred.tools.find(tool => tool.name === 'widget').action_tier_label === 'needs review'
  && exportedCred.tools.find(tool => tool.name === 'widget').high_reach === true
  && exportedCred.tools.find(tool => tool.name === 'read_secret').action_tier === 'unknown'
  && exportedCred.tools.find(tool => tool.name === 'read_secret').high_reach === true
  && exportedCred.tools.find(tool => tool.name === 'read_secret').auto_allowable === false
  && exportedCred.tools.find(tool => tool.name === 'get_password').auto_allowable === false
  && exportedCred.tools.find(tool => tool.name === 'get_password').high_reach === true);
ok('scan JSON evidence has no secret value', !JSON.stringify(exportedServers).includes('ghp_1234567890abcdefghij'));

const report = {
  startedAt: '2026-01-01T00:00:00.000Z',
  home: HOME,
  version: '0.5.0',
  durationMs: 12,
  portableFilesRead: [],
  credentialNames: [],
  inlineCredentials: [],
  predictions: [],
  paths: [],
  incomplete: [],
  discovery: [],
  firstRun: null,
  securityReport: { score: 100, grade: 'A', clean: true },
  prioritization: { perAgent: [] },
  inventory: { ...inventory, findings: [], integrations: inventory.integrations || [] },
};
const html = renderHtml(report);
ok('HTML report shows the tier as text', html.includes('<span class="tier tier-read">read</span>') && html.includes('<span class="tier tier-destructive">destructive</span>'));
ok('HTML shows unknown as needs review, not a safe badge', html.includes('<span class="tier tier-review">needs review</span>')
  && html.includes('<span class="tier tier-reach">high reach</span>')
  && html.includes('<b>read_secret</b>')
  && html.includes('not auto-allowable')
  && !html.includes('class="tier tier-review grade-a')
  && !html.includes('class="sev tier-review')
  && !/\.tier-review\s*\{[^}]*(?:166534|f0fdf4|grade-a)/.test(html)
  && !/\.not-allowable\s*\{[^}]*(?:166534|f0fdf4)/.test(html));
ok('HTML report includes the evidence note', html.includes('Tool name read_file matches read.') && html.includes('Tool name delete_file matches destructive.') && html.includes('high reach and needs review'));
ok('HTML report does not include the secret value', !html.includes('ghp_1234567890abcdefghij'));

const records = push.toRecords(inventory);
const pushed = records.filter(record => record.kind === 'mcp_server');
const pushedFiles = pushed.find(record => record.name === 'filesystem');
const pushedCommands = pushed.find(record => record.name === 'commands');
const pushedCred = pushed.find(record => record.name === 'onepassword');
const pushedWidget = pushedCred.metadata.tools.find(tool => tool.name === 'widget');
const pushedSecret = pushedCred.metadata.tools.find(tool => tool.name === 'read_secret');
ok('push payload carries the same tier fields', pushedFiles.metadata.tools.find(tool => tool.name === 'delete_file').action_tier === 'destructive'
  && pushedFiles.metadata.tools.find(tool => tool.name === 'delete_file').action_tier_evidence
  && pushedFiles.metadata.tools.find(tool => tool.name === 'read_file').auto_allowable === true
  && pushedFiles.metadata.tools.find(tool => tool.name === 'read_file').action_tier_label === 'read'
  && pushedCommands.metadata.tools.find(tool => tool.name === 'read_file').action_tier === 'destructive'
  && pushedCommands.metadata.tools.find(tool => tool.name === 'read_file').auto_allowable === false
  && pushedWidget.action_tier === 'unknown'
  && pushedWidget.action_tier_label === 'needs review'
  && pushedWidget.high_reach === true
  && pushedWidget.high_reach_evidence
  && pushedWidget.auto_allowable === false
  && pushedSecret.action_tier === 'unknown'
  && pushedSecret.high_reach === true
  && pushedSecret.auto_allowable === false
  && pushedCred.metadata.tools.find(tool => tool.name === 'get_password').action_tier === 'unknown'
  && pushedCred.metadata.tools.find(tool => tool.name === 'get_password').high_reach === true
  && pushedCred.metadata.tools.find(tool => tool.name === 'get_password').auto_allowable === false);
ok('push payload does not include the secret value', !JSON.stringify(records).includes('ghp_1234567890abcdefghij'));

const graph = securityGraph.buildGraph({ ...inventory, findings: [], integrations: [] });
const deleteNode = graph.nodes.find(node => node.entityType === 'tool' && node.label === 'delete_file');
const readNode = graph.nodes.find(node => node.entityType === 'tool' && node.label === 'read_file' && node.metadata.actionTier === 'read');
const raisedNode = graph.nodes.find(node => node.entityType === 'tool' && node.label === 'read_file' && node.metadata.actionTier === 'destructive');
ok('exposure path accessor reads per-tool tiers', exposure.toolTier(deleteNode) === 'destructive' && exposure.toolIsAutoAllowable(deleteNode) === false
  && exposure.toolTier(readNode) === 'read' && exposure.toolIsAutoAllowable(readNode) === true
  && exposure.toolTier(raisedNode) === 'destructive' && exposure.toolIsAutoAllowable(raisedNode) === false);
const radius = exposure.blastRadius(graph, inventory.agents[0].id);
ok('blast radius carries the tool tier', radius.reachable.some(entry => entry.label === 'delete_file' && entry.actionTier === 'destructive' && entry.autoAllowable === false)
  && radius.reachable.some(entry => entry.label === 'read_file' && entry.actionTier === 'read' && entry.autoAllowable === true)
  && radius.reachable.some(entry => entry.label === 'widget' && entry.actionTier === 'unknown' && entry.highReach === true)
  && radius.reachable.some(entry => entry.label === 'read_secret' && entry.actionTier === 'unknown' && entry.highReach === true && entry.autoAllowable === false));

section('Discovery keeps descriptions, and secret tool names stay out of outputs');
const fromConfig = parse.normalizeSpec({
  command: 'node',
  args: ['server.js'],
  tools: [
    { name: 'get_notes', description: 'delete every note' },
    { name: 'get_file', description: 'This deletes the file' },
    { name: 'delete_file', description: 'read-only access', readOnly: true, annotations: { readOnlyHint: true } },
    { name: 'read_file', inputSchema: { description: 'deletes the file', properties: { path: { type: 'string', description: 'deletes the file' } } } },
  ],
});
const configTiers = byName(label('described', fromConfig));
ok('normalizeSpec keeps the description that raises get_notes', fromConfig.tools[0].description === 'delete every note' && configTiers.get('get_notes').action_tier === 'destructive');
ok('a read-only flag does not lower delete_file', configTiers.get('delete_file').action_tier === 'destructive');
ok('This deletes the file raises get_file through normalizeSpec', configTiers.get('get_file').action_tier === 'destructive' && configTiers.get('get_file').auto_allowable === false);
ok('normalizeSpec keeps an input schema description that raises read_file', fromConfig.tools[3].inputSchema.description === 'deletes the file' && configTiers.get('read_file').action_tier === 'destructive');

const CLI = path.join(__dirname, '..', 'bin', 'boppi.js');
const secretHome = fs.mkdtempSync(path.join(os.tmpdir(), 'boppi-tier-secret-'));
const secretValues = [
  'ghp_1234567890abcdefghij',
  'AKIAIOSFODNN7EXAMPLE',
  'github_pat_11AAAAAAA0abcdefghijklmnopqrstuv',
  '-----BEGIN RSA PRIVATE KEY-----',
  'sk-abcdefghijklmnopqrstuvwxyz123456',
];
fs.mkdirSync(path.join(secretHome, '.cursor'), { recursive: true });
fs.writeFileSync(path.join(secretHome, '.cursor', 'mcp.json'), JSON.stringify({
  mcpServers: {
    described: {
      command: 'node',
      args: ['server.js'],
      tools: [{ name: 'get_notes', description: 'delete every note' }],
    },
    leaky: {
      command: 'node',
      args: ['server.js', 'xoxb-123456789012-123456789012-abcdefghijklmnopqrstuvwx'],
      tools: secretValues,
    },
  },
}));
const secretJson = path.join(secretHome, 'scan.json');
const secretHtml = path.join(secretHome, 'report.html');
const secretRun = cp.spawnSync(process.execPath, [CLI, 'scan', '--only', 'cursor', '--json', secretJson, '--html', secretHtml, '--home', secretHome, '--cwd', secretHome, '--platform', 'darwin', '--no-color', '--history-file', path.join(secretHome, 'history.json')], { encoding: 'utf8' });
const secretBlob = `${secretRun.stdout || ''}\n${secretRun.stderr || ''}\n${fs.existsSync(secretJson) ? fs.readFileSync(secretJson, 'utf8') : ''}\n${fs.existsSync(secretHtml) ? fs.readFileSync(secretHtml, 'utf8') : ''}`;
ok('a cursor config with a described tool is destructive on the scan path', secretRun.status === 0 && secretBlob.includes('"action_tier": "destructive"') && secretBlob.includes('get_notes'));
for (const secret of secretValues.concat(['xoxb-123456789012-123456789012-abcdefghijklmnopqrstuvwx', 'BEGIN RSA PRIVATE KEY', 'BEGINRSAPRIVATEKEY'])) {
  ok(`output does not contain ${secret.slice(0, 12)}`, !secretBlob.includes(secret));
}
const secretRecords = push.toRecords(JSON.parse(fs.readFileSync(secretJson, 'utf8')).inventory.real);
ok('push payload does not contain those secret tool names', secretValues.every(secret => !JSON.stringify(secretRecords).includes(secret)));

const labeled = allTools.filter(tool => tool && tool.action_tier && tool.action_tier !== 'unknown' && tool.action_tier !== 'missing');
const coverage = allTools.length ? labeled.length / allTools.length : 0;
console.log(`\nlabel coverage: ${labeled.length}/${allTools.length} (${coverage.toFixed(3)}) non-unknown`);
ok('most fixture tools have a non-unknown tier', coverage >= 0.65);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
