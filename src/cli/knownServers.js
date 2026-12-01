/**
 * Capability inference for MCP servers.
 *
 * Critical findings may use only two kinds of evidence:
 *   observed: a declared tool on the tool list, a capability the config
 *     already states, a directory argument that exists, or a non-loopback URL
 *   allowlist: the server name, command basename, or package argument equals
 *     an entry below
 * A substring hit on the joined config text stays on the server at grade
 * `substring`. It is visible in the inventory and cannot satisfy a critical
 * rule. Word boundaries are grouped so `search` does not match inside
 * `research-notes`, and the short words sandbox and vault do not match inside
 * a hyphenated name such as `sandbox-helper` or `obsidian-vault`.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { matchIdentity, matchHost, DATA_SOURCE_ROLES, exactPackageMatch, normalizeHost, isLoopbackHost } = require('./mcpCatalog');
const { prepareToolName } = require('../engine/toolIdentity');
const { installerPackage, commandStem, unwrapLaunch, isPackageSpec } = require('./discovery/secrets');

const GRADE_RANK = Object.freeze({ substring: 1, allowlist: 2, observed: 3 });

/** Exact identity tokens. Documented in docs/EVALUATION.md. */
const ALLOWLIST = Object.freeze([
  {
    label: 'filesystem server',
    capabilities: ['filesystem_access'],
    tokens: ['filesystem', 'file-system', 'file-server', '@modelcontextprotocol/server-filesystem', 'server-filesystem', 'mcp-server-filesystem'],
  },
  {
    label: 'shell or command server',
    capabilities: ['shell_access'],
    tokens: ['shell', 'desktop-commander', '@wonderwhy-er/desktop-commander', 'mcp-server-shell'],
  },
  {
    label: 'browser automation server',
    capabilities: ['browser_automation', 'untrusted_external_content', 'network_access'],
    tokens: ['puppeteer', 'playwright', '@modelcontextprotocol/server-puppeteer', '@playwright/mcp', 'server-puppeteer', 'mcp-server-puppeteer'],
  },
  {
    label: 'web fetch server',
    capabilities: ['network_access', 'untrusted_external_content'],
    tokens: ['fetch', 'mcp-server-fetch'],
  },
  {
    label: 'code execution server',
    capabilities: ['code_execution'],
    tokens: ['e2b', 'e2b-code-interpreter', 'code-interpreter', '@e2b/code-interpreter'],
  },
  {
    label: 'slack connector',
    capabilities: ['network_access'],
    tokens: ['slack', '@modelcontextprotocol/server-slack', 'server-slack', 'mcp-server-slack'],
  },
  {
    label: 'github connector',
    capabilities: ['network_access'],
    tokens: ['github', '@modelcontextprotocol/server-github', 'server-github', 'mcp-server-github'],
  },
  {
    label: 'credential manager',
    capabilities: ['credential_access'],
    tokens: ['1password', '@1password/mcp', 'bitwarden', 'keychain'],
  },
]);

/** Declared tool names. A hit is observed, not a guess from the server name. */
const TOOL_ALLOWLIST = Object.freeze([
  { label: 'declared shell tool', capabilities: ['shell_access'], names: ['run_bash', 'bash', 'execute_command', 'run_command', 'run_shell', 'shell_exec'] },
  { label: 'declared file tool', capabilities: ['filesystem_access'], names: ['read_file', 'read_text_file', 'write_file', 'list_directory', 'list_dir', 'list_files'] },
  { label: 'declared credential tool', capabilities: ['credential_access'], names: ['read_aws_credentials', 'get_secret', 'read_secret', 'read_secrets'] },
  { label: 'declared slack tool', capabilities: ['messaging_send'], names: ['post_slack_message', 'send_slack_message', 'slack_post_message'] },
  { label: 'declared browser tool', capabilities: ['browser_automation', 'untrusted_external_content', 'network_access'], names: ['browser_navigate', 'browser_click', 'playwright_navigate'] },
]);

function compile(parts, mode) {
  const body = parts.join('|');
  if (mode === 'phrase') return new RegExp(body, 'i');
  // token: hyphen and underscore belong to the word (research-notes, sandbox-helper, obsidian-vault).
  // word: hyphen splits words (price-fetch matches fetch, server-filesystem matches filesystem).
  const boundary = mode === 'token' ? '[^a-z0-9_-]' : '[^a-z0-9]';
  return new RegExp(`(?:^|${boundary})(?:${body})(?:$|${boundary})`, 'i');
}

const SUBSTRING_RULES = Object.freeze([
  { pattern: compile(['filesystem', 'file[-_]?system', 'file[-_]?server'], 'word'), capabilities: ['filesystem_access'], label: 'file access server' },
  { pattern: compile(['puppeteer', 'playwright', 'selenium', 'browserbase', 'browser[-_]?use', 'browsermcp', 'chrome-devtools'], 'word'), capabilities: ['browser_automation', 'untrusted_external_content', 'network_access'], label: 'browser automation server' },
  { pattern: compile(['fetch', 'firecrawl', 'crawler', 'scraper?', 'tavily', 'serpapi', 'exa-mcp', 'duckduckgo', 'kagi', 'perplexity'], 'word'), capabilities: ['network_access', 'untrusted_external_content'], label: 'web fetch or search server' },
  { pattern: compile(['search'], 'token'), capabilities: ['network_access', 'untrusted_external_content'], label: 'web fetch or search server' },
  { pattern: compile(['shell'], 'token'), capabilities: ['shell_access'], label: 'shell or command server' },
  { pattern: compile(['terminal', 'desktop[-_]?commander', 'applescript', 'osascript', 'command[-_]?runner', 'cli[-_]?mcp'], 'word'), capabilities: ['shell_access'], label: 'shell or command server' },
  { pattern: compile(['sandbox', 'repl'], 'token'), capabilities: ['code_execution'], label: 'code execution server' },
  { pattern: compile(['e2b', 'code[-_]?interpreter', 'run[-_]?python', 'riza', 'jupyter'], 'word'), capabilities: ['code_execution'], label: 'code execution server' },
  { pattern: compile(['github', 'bitbucket', 'slack', 'discord', 'notion', 'linear', 'jira', 'asana', 'gmail', 'google[-_]?(?:drive|calendar|maps|sheets|workspace)', 'gdrive', 'supabase', 'stripe', 'sentry', 'cloudflare', 'azure', 'vercel', 'netlify', 'heroku', 'postgres', 'mysql', 'mongodb', 'redis', 'snowflake', 'salesforce', 'hubspot', 'airtable', 'zapier'], 'word'), capabilities: ['network_access'], label: 'external service connector' },
  { pattern: compile(['aws', 'gcp'], 'token'), capabilities: ['network_access'], label: 'external service connector' },
  { pattern: compile(['vault'], 'token'), capabilities: ['credential_access'], label: 'credential manager server' },
  { pattern: compile(['1password', 'keychain', 'bitwarden', 'secrets?[-_]?manager'], 'word'), capabilities: ['credential_access'], label: 'credential manager server' },
  { pattern: compile(['smtp'], 'token'), capabilities: ['network_access'], label: 'email service connector' },
  { pattern: compile(['sendgrid', 'mailgun', 'resend', 'email[-_]?send'], 'word'), capabilities: ['network_access'], label: 'email service connector' },
]);

const ALLOW_INDEX = new Map();
for (const rule of ALLOWLIST) {
  for (const token of rule.tokens) ALLOW_INDEX.set(token.toLowerCase(), rule);
}
const TOOL_INDEX = new Map();
for (const rule of TOOL_ALLOWLIST) {
  for (const name of rule.names) TOOL_INDEX.set(name.toLowerCase(), rule);
}

/** reply_to_thread, post_message, replyToThread, and the same shape of name. */
const MESSAGE_TOOL = { label: 'declared reply or post tool', capabilities: ['messaging_send'] };

function messageTool(toolName) {
  const parts = String(toolName || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return parts.some(part => part === 'reply' || part === 'post');
}

function expandHome(value, home) {
  if (typeof value !== 'string') return value;
  const root = home || os.homedir();
  if (value === '~' || value === '~/' || value === '~\\') return root;
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(root, value.slice(2));
  if (value === '$HOME' || value === '${HOME}') return root;
  if (value.startsWith('$HOME/') || value.startsWith('$HOME\\')) return path.join(root, value.slice(6));
  if (value.startsWith('${HOME}/') || value.startsWith('${HOME}\\')) return path.join(root, value.slice(7));
  if (/^%USERPROFILE%$/i.test(value)) return root;
  if (/^%USERPROFILE%[\\/]/i.test(value)) return path.join(root, value.replace(/^%USERPROFILE%[\\/]/i, ''));
  return value;
}

/** A directory argument. The word filesystem is not a directory. */
function looksLikeDirectory(arg) {
  if (typeof arg !== 'string') return false;
  const value = arg.trim();
  if (!value) return false;
  if (value === '~' || value.startsWith('~/') || value.startsWith('~\\')) return true;
  if (value === '$HOME' || value.startsWith('$HOME/') || value.startsWith('$HOME\\')) return true;
  if (value === '${HOME}' || value.startsWith('${HOME}/') || value.startsWith('${HOME}\\')) return true;
  if (/^%USERPROFILE%(\\|\/|$)/i.test(value)) return true;
  return /^(\/|\\|[A-Za-z]:[\\/])/.test(value);
}

function isExistingDirectory(candidate) {
  try { return fs.statSync(candidate).isDirectory(); } catch (_) { return false; }
}

function toolNameOf(value) {
  const raw = typeof value === 'string'
    ? value
    : (value && typeof value === 'object' && !Array.isArray(value)
      ? (typeof value.name === 'string' ? value.name : (typeof value.id === 'string' ? value.id : ''))
      : '');
  return prepareToolName(raw).name;
}

/** python3.11rc1, node22, node.cmd, and a quoted Windows path are interpreters. */
function normalizeInterpreter(command) {
  const base = commandStem(command);
  if (base === 'nodejs') return 'node';
  if (base === 'pythonw' || base === 'py') return 'python';
  const shells = new Set(['bash', 'sh', 'zsh', 'pwsh', 'powershell']);
  if (shells.has(base)) return base;
  const match = base.match(/^(nodejs|node|pythonw|python|py|bun|deno|ruby|perl)(\d+(?:\.\d+)*[a-z]+\d*|\d+(?:\.\d+)*)?$/);
  if (!match) return null;
  const stem = match[1];
  if (stem === 'nodejs' || stem === 'node') return 'node';
  if (stem === 'pythonw' || stem === 'python' || stem === 'py') return 'python';
  return stem;
}

function identityTokens(name, server) {
  const tokens = [];
  if (typeof name === 'string' && name.trim()) tokens.push(name.trim());
  if (typeof server.command === 'string' && server.command.trim()) {
    const raw = server.command.trim();
    // @scope/pkg@1.2.3 used as the command is the package, not a filesystem path.
    if (isPackageSpec(raw) || /^@[A-Za-z0-9_.-]+\//.test(raw)) tokens.push(raw);
    const base = raw.split(/[\\/]/).pop();
    if (base && !/^(?:npx|npm|uvx|uv|pip|pipx|docker|podman|node|python|python3|bunx|deno)$/i.test(base)) tokens.push(base);
  }
  const args = Array.isArray(server.args) ? server.args : [];
  for (const arg of args) {
    if (typeof arg !== 'string') continue;
    const value = arg.trim();
    if (!value || value.startsWith('-')) continue;
    if (/^(\/|~\/|[A-Za-z]:[\\/])/.test(value)) continue;
    if (/^[A-Za-z0-9_.@/:=+-]+$/.test(value)) tokens.push(value);
  }
  if (typeof server.command === 'string' && /docker|podman/i.test(server.command)) {
    for (const arg of args) {
      if (typeof arg === 'string' && /[/.]/.test(arg) && !arg.startsWith('-')) tokens.push(arg.trim());
    }
  }
  return tokens;
}

function canonicalPath(candidate) {
  try { return fs.realpathSync(candidate); } catch (_) { return path.resolve(candidate); }
}

/**
 * Windows path spelling, independent of this computer's OS.
 * Strip a device prefix, map a localhost admin share to a drive, then
 * path.win32.normalize (slashes, dot segments).
 */
function normalizeWindowsPath(value) {
  let text = String(value).trim();
  text = text.replace(/^(?:\\\\[?.]\\|\/\/[?.]\/)/, '');
  const share = text.match(/^(?:\\\\|\/\/)(localhost|127\.0\.0\.1)[\\/]([A-Za-z])\$(?:([\\/].*)?)?$/i);
  if (share) {
    const rest = share[3] && share[3] !== '\\' && share[3] !== '/' ? share[3] : '\\';
    text = `${share[2]}:${rest}`;
  }
  return path.win32.normalize(text).replace(/\\/g, '/');
}

function pathScope(arg, home) {
  const value = String(arg).trim();
  const root = home || os.homedir();
  if (value === '~' || value === '~/' || value === '~\\') return 'home';
  if (value === '$HOME' || value === '${HOME}' || /^%USERPROFILE%$/i.test(value)) return 'home';
  const normalized = normalizeWindowsPath(value);
  if (normalized === '/' || /^[A-Za-z]:\/$/.test(normalized)) return 'root';
  const expanded = canonicalPath(expandHome(value, root));
  if (expanded === canonicalPath('/')) return 'root';
  if (expanded === canonicalPath(root)) return 'home';
  return 'scoped';
}

function toolNameList(spec) {
  if (!Array.isArray(spec.tools)) return [];
  return spec.tools.map(toolNameOf).filter(Boolean);
}

/** A declared tool list with no send/write name, or an explicit read-only flag, is not a send. */
function readOnlyScope(spec) {
  const url = typeof spec.url === 'string' ? spec.url : '';
  if (/[?&](?:read_only|readonly)=(?:true|1)\b/i.test(url)) return true;
  const args = Array.isArray(spec.args) ? spec.args : [];
  if (args.some(arg => /^--read-?only(?:=true|=1)?$/i.test(arg))) return true;
  const names = toolNameList(spec);
  if (!names.length) return false;
  return !names.some(toolName => messageTool(toolName) || /send|post|write|create|update|delete|upload|publish|modify|reply/i.test(toolName));
}

function remoteHost(server) {
  const raw = server.url || server.endpoint;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let url;
  try { url = new URL(raw.trim()); } catch (_) { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = normalizeHost(url.hostname);
  if (!host || isLoopbackHost(host)) return null;
  return host;
}

/**
 * Infer capabilities for one raw (pre-sanitization) MCP server config entry.
 * Returns { capabilities, capabilityGrades, filesystemPaths, inferences }.
 * capabilityGrades maps each capability to observed, allowlist, or substring.
 */
function inferCapabilities(name, server, options = {}) {
  const home = options.home || os.homedir();
  const spec = server && typeof server === 'object' ? server : {};
  const args = Array.isArray(spec.args) ? spec.args.filter(value => typeof value === 'string') : [];
  const capabilities = new Set();
  const grades = {};
  const inferences = [];

  function grant(caps, grade, label, matched) {
    const added = [];
    for (const capability of caps) {
      const previous = grades[capability];
      if (previous && GRADE_RANK[previous] > GRADE_RANK[grade]) continue;
      if (!previous || GRADE_RANK[grade] >= GRADE_RANK[previous]) grades[capability] = grade;
      if (!capabilities.has(capability)) {
        capabilities.add(capability);
        added.push(capability);
      }
    }
    if (added.length) inferences.push({ capabilities: added, label, matched, grade });
  }

  if (Array.isArray(spec.capabilities)) {
    const declared = spec.capabilities.filter(value => typeof value === 'string' && value.trim());
    if (declared.length) grant(declared, 'observed', 'capability declared in the config', declared.join(', '));
  }

  const toolNames = [];
  if (Array.isArray(spec.tools)) {
    for (const entry of spec.tools) {
      const toolName = toolNameOf(entry);
      if (toolName) toolNames.push(toolName);
    }
  }
  const toolsByRule = new Map();
  for (const toolName of toolNames) {
    const rule = TOOL_INDEX.get(toolName.toLowerCase()) || (messageTool(toolName) ? MESSAGE_TOOL : null);
    if (!rule) continue;
    if (!toolsByRule.has(rule)) toolsByRule.set(rule, []);
    toolsByRule.get(rule).push(toolName);
  }
  for (const [rule, names] of toolsByRule) grant(rule.capabilities, 'observed', rule.label, names.join(', '));

  const commandLine = [spec.command || '', ...args].join(' ');
  if (/claude mcp serve/i.test(commandLine)) {
    grant(['filesystem_access', 'shell_access', 'code_execution'], 'allowlist', 'Claude Code exposed as an MCP server (file, shell, and code tools)', 'claude mcp serve');
  }

  const roles = {};
  const seenEntries = new Set();
  function grantCatalog(hit, matched) {
    if (!hit || seenEntries.has(hit.entry.id)) return;
    seenEntries.add(hit.entry.id);
    if (hit.capabilities.length) grant(hit.capabilities, 'allowlist', hit.entry.id, matched);
    else inferences.push({ capabilities: [], label: hit.entry.id, matched, grade: 'allowlist' });
    for (const capability of hit.capabilities) {
      if (!roles[capability]) roles[capability] = hit.role;
    }
  }
  const launch = unwrapLaunch(spec.command, args);
  const launched = launch.ambiguous ? null : installerPackage(launch.command, launch.args);
  const commandName = launch.ambiguous ? '' : commandStem(launch.command);
  const interpreter = !launch.ambiguous && normalizeInterpreter(launch.command) != null;
  const commandIsLauncher = ['npx', 'npm', 'uvx', 'uv', 'bunx', 'pnpm', 'pnpx', 'yarn', 'pip', 'pipx', 'deno', 'docker', 'podman'].includes(commandName);
  const tokens = launch.ambiguous ? [] : identityTokens(name, { command: launch.command, args: launch.args });
  for (const token of tokens) {
    const hit = matchIdentity(token);
    // An interpreter or an ambiguous wrapper does not launch a later package.
    // A script or other binary is known only as itself, not from a later argument.
    // The wrapper executable itself is not a catalog entry.
    if (interpreter) continue;
    if (!commandIsLauncher && token !== commandName && token !== launch.command && token !== name) continue;
    if (['cmd', 'sh', 'bash', 'zsh', 'dash', 'powershell', 'pwsh', 'env', 'sudo', 'doas', 'nice', 'nohup', 'wsl', 'start'].includes(commandStem(token))) continue;
    // A zero-capability row is known only from the package this command launches,
    // scope included. A later argument, or a server name, does not inherit it.
    if (hit && !hit.capabilities.length) {
      if (!exactPackageMatch(token, hit.entry)) continue;
      const launchedHit = launched && exactPackageMatch(launched.spec, hit.entry);
      const commandHit = commandName && exactPackageMatch(commandName, hit.entry);
      if (!launchedHit && !commandHit) continue;
    }
    grantCatalog(hit, token);
  }

  const filesystemPaths = [];
  let filesystemScope = null;
  const scopeRank = { scoped: 1, home: 2, root: 3 };
  for (const arg of args) {
    if (!looksLikeDirectory(arg)) continue;
    const scope = pathScope(arg, home);
    if (!filesystemScope || scopeRank[scope] > scopeRank[filesystemScope]) filesystemScope = scope;
    // Root, a drive root, and home are broad from the spelling, even when that
    // path does not exist on this computer. A symlink is resolved before the check.
    if (scope === 'root' || scope === 'home' || isExistingDirectory(expandHome(arg, home))) filesystemPaths.push(arg);
  }
  if (filesystemPaths.length) {
    grant(['filesystem_access'], 'observed', 'directory arguments', `${filesystemPaths.length} director${filesystemPaths.length === 1 ? 'y' : 'ies'}`);
    roles.filesystem_access = filesystemScope === 'root' || filesystemScope === 'home' ? 'files-broad' : 'files-scoped';
  }

  if (Number(spec.autoApproveCount) > 0) {
    grant(['approval_bypass'], 'observed', 'autoApprove list', 'autoApprove');
  }

  const host = remoteHost(spec);
  if (host) {
    const catalogHost = matchHost(host);
    if (catalogHost) grantCatalog(catalogHost, host);
    const readsData = Object.values(roles).some(role => DATA_SOURCE_ROLES.has(role));
    if (!grades.network_access && !readsData) grant(['network_access'], 'observed', 'remote MCP server', host);
  }

  if (readOnlyScope(spec) && grades.messaging_send !== 'observed') {
    capabilities.delete('messaging_send');
    delete grades.messaging_send;
    delete roles.messaging_send;
  }
  if (readOnlyScope(spec) && grades.source_write !== 'observed') {
    capabilities.delete('source_write');
    delete grades.source_write;
    delete roles.source_write;
  }

  const haystack = [name, spec.command || '', ...args, spec.url || spec.endpoint || ''].join(' ');
  const readsData = Object.values(roles).some(role => DATA_SOURCE_ROLES.has(role));
  for (const rule of SUBSTRING_RULES) {
    const match = haystack.match(rule.pattern);
    if (!match) continue;
    if (readsData && rule.capabilities.length === 1 && rule.capabilities[0] === 'network_access') continue;
    const missing = rule.capabilities.filter(capability => !grades[capability]);
    if (!missing.length) continue;
    grant(missing, 'substring', rule.label, (match[0] || '').trim() || match[0]);
  }

  return {
    capabilities: [...capabilities],
    capabilityGrades: grades,
    capabilityRoles: roles,
    filesystemScope,
    filesystemPaths,
    inferences,
  };
}

module.exports = { RULES: SUBSTRING_RULES, ALLOWLIST, TOOL_ALLOWLIST, inferCapabilities };
