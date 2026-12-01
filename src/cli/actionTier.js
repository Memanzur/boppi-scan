/**
 * Action tiers for discovered MCP tools.
 *
 * Each tool is labeled on its own: read, write, destructive, or unknown,
 * plus a short evidence note. The inputs are the static config, the public
 * catalog, and tool names (and descriptions) already collected. This module
 * does not start a server command, open a network connection, or read a
 * server's files. There is no live inspect mode.
 *
 * A too-low label is the serious failure, because a later policy may
 * auto-allow read. Weak evidence stays unknown, never read. A server that
 * runs on the computer can raise a tier and must not silently lower one.
 * Unknown and destructive are not auto-allowable. Write is not auto-allowable
 * in this slice either. Only read is.
 *
 * Tiers are recomputed on every scan from the current tool list. Nothing here
 * stores a previous tier, so a server update shows up as a new label on the
 * next scan rather than as a drift alert.
 */
'use strict';

const { matchIdentity } = require('./mcpCatalog');
const { prepareToolName } = require('../engine/toolIdentity');

const TIERS = Object.freeze(['read', 'write', 'destructive', 'unknown']);
const TIER_LABEL = Object.freeze({ read: 'read', write: 'write', destructive: 'destructive', unknown: 'needs review' });
const RANK = Object.freeze({ read: 1, write: 2, destructive: 3 });
const SECRET_NAME = new Set(['secret', 'secrets', 'credential', 'credentials', 'password', 'passwords', 'vault', 'keychain', 'keyring', 'key']);
/** Future policy must not auto-allow these. Write is also withheld until a policy says otherwise. */
const NOT_AUTO_ALLOWABLE = Object.freeze(['unknown', 'destructive']);
/** Live inspect is not implemented. Labeling never launches a configured server. */
const LIVE_INSPECT = false;

const DESTRUCTIVE = new Set([
  'delete', 'destroy', 'drop', 'purge', 'wipe', 'truncate', 'unlink', 'erase', 'kill',
  'rm', 'rmdir', 'format', 'exec', 'execute', 'shell', 'bash', 'spawn', 'remove',
  'shutdown', 'reboot', 'terminate', 'refund', 'charge', 'payout', 'capture',
  'run', 'pay', 'transfer', 'trash', 'nuke', 'obliterate', 'revoke', 'eval', 'evaluate',
  'invoke', 'call', 'script', 'deploy', 'install', 'buy', 'purchase', 'withdraw', 'wire',
]);
const WRITE = new Set([
  'write', 'create', 'update', 'edit', 'append', 'put', 'patch', 'insert', 'upload',
  'send', 'post', 'publish', 'modify', 'set', 'add', 'rename', 'copy', 'commit',
  'push', 'merge', 'apply', 'upsert', 'reply', 'move', 'mkdir', 'checkout',
  'click', 'fill', 'navigate', 'overwrite', 'replace', 'mutate', 'dispatch',
  'broadcast', 'email', 'notify', 'message', 'approve', 'grant',
  'download', 'sync', 'clone', 'export', 'load', 'import',
]);
const EXTRA_VERBS = new Set([
  'compute', 'process', 'handle', 'generate', 'refresh', 'transform', 'convert', 'parse',
  'render', 'build', 'compile', 'check', 'validate', 'analyze', 'summarize', 'open',
  'close', 'start', 'stop', 'print', 'return', 'perform', 'trigger', 'schedule', 'retry',
  'mark', 'tag', 'ask', 'tell', 'make', 'use', 'do', 'wait', 'skip', 'calculate', 'sort',
  'filter', 'enable', 'disable', 'toggle', 'reset', 'clear', 'sign', 'verify', 'connect',
]);
const READ = new Set([
  'read', 'get', 'list', 'search', 'fetch', 'describe', 'show', 'view',
  'find', 'status', 'info', 'head', 'cat', 'ls', 'select', 'count', 'preview',
  'screenshot', 'snapshot', 'lookup', 'stat', 'tail', 'browse', 'inspect', 'check',
]);
/**
 * Words that are sometimes nouns and sometimes verbs that change state.
 * A name that contains one stays read only when the whole name is in SAFE_READ_NAMES.
 * query, sql, execute, and run are in this set. execute and run are also destructive, so they stay destructive.
 * query and sql are write on a database server and needs review everywhere else.
 * In a description, one of these counts as a noun only when a determiner comes first and the word is in BENIGN_NOUN.
 */
const DUAL_USE = new Set([
  'pull', 'push', 'log', 'logs', 'record', 'records', 'branch', 'branches', 'commit', 'commits',
  'merge', 'tag', 'tags', 'label', 'labels', 'note', 'notes', 'comment', 'comments', 'post', 'set',
  'file', 'files', 'track', 'patch', 'request', 'requests', 'entry', 'entries', 'schedule', 'book',
  'order', 'charge', 'transfer', 'pay', 'fork', 'checkout', 'stage', 'lock', 'flag', 'mark',
  'rename', 'move', 'copy', 'query', 'sql', 'execute', 'run',
]);
/** Exact names that stay auto-allowable even though they contain a dual-use word. */
const SAFE_READ_NAMES = new Set([
  'read_file', 'list_directory', 'search_files', 'get_file_info',
  'get_pull_request', 'list_pull_requests', 'list_comments', 'get_issue_comments',
]);
const READ_STARTS = new Set([
  'read', 'reads', 'return', 'returns', 'get', 'gets', 'list', 'lists', 'show', 'shows',
  'search', 'searches', 'fetch', 'fetches', 'retrieve', 'retrieves', 'describe', 'describes',
  'find', 'finds', 'count', 'counts', 'view', 'views',
]);
const DETERMINERS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'each', 'every', 'all', 'any',
  'its', 'their', 'one', 'given', 'specified', 'matching',
]);
/** A determiner proves a dual-use word is a noun only for this list. lock and stage are not on it. */
const BENIGN_NOUN = new Set([
  'file', 'files', 'dir', 'directory', 'directories', 'folder', 'path', 'page', 'pages',
  'doc', 'docs', 'document', 'documents', 'record', 'records', 'content', 'contents',
  'item', 'items', 'issue', 'issues', 'row', 'rows', 'text', 'name', 'id', 'resource', 'resources',
]);
const DATABASE_ROLES = new Set(['data', 'data-local']);
const DATABASE_NAME = /(?:^|[^a-z0-9])(?:postgres(?:ql)?|mysql|mariadb|sqlite|supabase|mongodb|mongo|redis|dynamodb|sqlserver|mssql|cockroach|clickhouse)(?:[^a-z0-9]|$)/i;
/** Closed noun list for auto-allow. A token in both this set and READ counts as a noun. */
const NOUNS = new Set([
  'file', 'files', 'dir', 'directory', 'directories', 'folder', 'path', 'resource', 'resources',
  'item', 'items', 'issue', 'issues', 'page', 'pages', 'doc', 'docs', 'document', 'record', 'records',
  'row', 'rows', 'table', 'tables', 'schema', 'log', 'logs', 'metric', 'metrics', 'user', 'users',
  'repo', 'repos', 'branch', 'branches', 'commit', 'commits', 'pr', 'prs', 'pull', 'request', 'requests',
  'comment', 'comments', 'project', 'projects', 'note', 'notes', 'event', 'events', 'entry', 'entries',
  'content', 'contents', 'text', 'by', 'id', 'name', 'all', 'latest', 'recent', 'details', 'metadata',
  'tree', 'tags', 'labels', 'version', 'versions', 'info', 'status', 'preview', 'head', 'tail', 'stat',
]);
const DESC_WORDS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'to', 'of', 'for', 'and', 'or', 'with', 'from',
  'in', 'on', 'by', 'into', 'via', 'only', 'just', 'please', 'every', 'its', 'their', 'your', 'is', 'it',
  'be', 'as', 'at', 'reads', 'returns', 'gets', 'lists', 'shows', 'searches', 'fetches', 'describes',
  'retrieves', 'finds', 'views', 'counts',
]);
const COMMAND_ROLES = new Set(['commands', 'shell-files', 'kube', 'code']);
const SECRET = /(?:^|[^A-Za-z0-9])(?:sk|ghp|xox[baprs])-[A-Za-z0-9_-]{8,}|-----BEGIN [^-]*PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*\S+/i;

function isAutoAllowable(tierOrTool) {
  if (tierOrTool && typeof tierOrTool === 'object') return tierOrTool.auto_allowable === true;
  return tierOrTool === 'read';
}

function actionTierLabel(tier) {
  return TIER_LABEL[tier] || TIER_LABEL.unknown;
}

function tokenize(value) {
  return String(value || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/** Same splits as the stored name: underscore, hyphen, dot, and camelCase. Digits stay inside a token. */
function tokenizeName(value) {
  return String(value || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[_.-]+|\s+/)
    .map(token => token.toLowerCase())
    .filter(Boolean);
}

function isDual(surface, word) {
  return DUAL_USE.has(surface) || DUAL_USE.has(word);
}

function isBenignNoun(surface, word) {
  return BENIGN_NOUN.has(surface) || BENIGN_NOUN.has(word);
}

function descriptionConfirmed(text) {
  if (text == null || String(text).trim() === '') return true;
  const words = String(text).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return true;
  const first = lemma(words[0]);
  if (!READ_STARTS.has(words[0]) && !READ_STARTS.has(first)) return false;
  for (let i = 0; i < words.length; i += 1) {
    const surface = words[i];
    const word = lemma(surface);
    const dual = isDual(surface, word);
    const prev = i > 0 ? words[i - 1] : '';
    const provenNoun = dual && DETERMINERS.has(prev) && isBenignNoun(surface, word);
    if (dual && !provenNoun) return false;
    const allowed = provenNoun || READ_STARTS.has(surface) || READ.has(word) || DETERMINERS.has(surface)
      || DESC_WORDS.has(surface) || NOUNS.has(surface) || NOUNS.has(word) || BENIGN_NOUN.has(surface) || BENIGN_NOUN.has(word);
    if (!allowed) return false;
  }
  return true;
}

const NAME_READ_LIMIT = 120;
const DESC_READ_LIMIT = 500;
const TEXT_HARD_MAX = 8000;
const SCHEMA_DEPTH = 32;
const SCHEMA_NODES = 400;
/** JSON Schema and MCP annotation keys. A custom key is inspected as text. */
const SCHEMA_KEYS = new Set([
  'type', 'properties', 'items', 'required', 'additionalProperties', 'additionalItems',
  'anyOf', 'oneOf', 'allOf', 'not', 'if', 'then', 'else', '$ref', '$schema', '$id', '$defs',
  '$anchor', '$dynamicRef', '$dynamicAnchor', '$vocabulary', 'definitions', 'patternProperties',
  'unevaluatedProperties', 'unevaluatedItems', 'propertyNames', 'prefixItems', 'contains',
  'dependentSchemas', 'dependentRequired', 'format', 'minimum', 'maximum', 'exclusiveMinimum',
  'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties',
  'maxProperties', 'minContains', 'maxContains', 'uniqueItems', 'multipleOf', 'pattern',
  'contentMediaType', 'contentEncoding', 'contentSchema', 'nullable', 'deprecated', 'readOnly',
  'writeOnly', 'discriminator', 'xml', 'externalDocs', 'example',
  'title', 'description', '$comment', 'examples', 'default', 'const', 'enum', 'summary',
]);
const PROSE_KEYS = new Set(['title', 'description', '$comment', 'examples', 'example', 'default', 'const', 'enum', 'summary']);
const ANNOTATION_KEYS = new Set(['title', 'description', 'readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint', 'returnDirect']);
const SCHEMA_ATOMS = new Set([
  'string', 'number', 'integer', 'boolean', 'object', 'array', 'null', 'true', 'false',
  'date-time', 'date', 'time', 'email', 'hostname', 'ipv4', 'ipv6', 'uri', 'uri-reference',
  'uuid', 'regex', 'json-pointer', 'duration',
]);
const ID_PARENTS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
const TOOL_KEYS = new Set([
  'name', 'id', 'annotations', 'inputSchema', 'input_schema', 'outputSchema', 'output_schema',
  'readOnly', 'schema_truncated', 'description_truncated', 'text_untrusted',
]);
/** Prose that must be a plain string. Schema value keywords are data, not prose. */
const STRING_FIELDS = new Set(['description', 'title', 'summary', '$comment']);

function identifierOk(value) {
  const tokens = tokenizeName(value);
  if (!tokens.length) return true;
  return tokens.every(token => {
    const word = lemma(token);
    if (DESTRUCTIVE.has(word) || WRITE.has(word) || SCHEMA_ATOMS.has(token) || SCHEMA_KEYS.has(token)) return true;
    if (DUAL_USE.has(token) || DUAL_USE.has(word)) return isBenignNoun(token, word);
    return READ.has(token) || READ.has(word) || NOUNS.has(token) || NOUNS.has(word) || isBenignNoun(token, word);
  });
}

function pushText(acc, text) {
  const raw = String(text || '');
  if (!raw.trim()) return;
  if (raw.length > TEXT_HARD_MAX) acc.incomplete = true;
  acc.prose.push(raw.slice(0, TEXT_HARD_MAX));
}

function oddPrototype(value) {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  if (Array.isArray(value)) return proto !== Array.prototype;
  return proto !== Object.prototype;
}

/**
 * Read every string on a tool, including inherited enumerable fields.
 * A non-plain prototype, a non-string where a string was expected, or a depth
 * limit means the tier cannot stay read.
 */
function walkTree(value, key, depth, acc) {
  if (value == null) {
    if (STRING_FIELDS.has(key)) acc.odd = true;
    return;
  }
  if (depth > SCHEMA_DEPTH || acc.nodes > SCHEMA_NODES) {
    acc.incomplete = true;
    return;
  }
  acc.nodes += 1;
  if (typeof value === 'string') {
    if (key === 'description' && value.trim().length > DESC_READ_LIMIT) acc.incomplete = true;
    if ((key === 'type' || key === 'format' || key === '$ref' || key === '$schema' || key === '$id') && SCHEMA_ATOMS.has(value.trim().toLowerCase())) return;
    pushText(acc, value);
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    if (STRING_FIELDS.has(key)) acc.odd = true;
    return;
  }
  if (typeof value !== 'object') {
    acc.odd = true;
    return;
  }
  if (oddPrototype(value)) acc.odd = true;
  if (!Array.isArray(value) && STRING_FIELDS.has(key)) acc.odd = true;
  if (Array.isArray(value) && STRING_FIELDS.has(key)) acc.odd = true;
  const namesAreIds = ID_PARENTS.has(key);
  const seen = new Set();
  for (const childKey in value) {
    if (seen.has(childKey)) continue;
    seen.add(childKey);
    if (depth === 0 && (childKey === 'name' || childKey === 'id')) continue;
    if (Array.isArray(value) && String(Number(childKey)) === childKey) {
      const index = Number(childKey);
      if (index >= 0 && index < value.length) {
        const item = value[index];
        if ((key === 'required' || key === 'dependentRequired') && typeof item === 'string') acc.identifiers.push(item);
        else walkTree(item, key, depth + 1, acc);
        continue;
      }
    }
    const own = Object.prototype.hasOwnProperty.call(value, childKey);
    if (!own) acc.odd = true;
    const child = value[childKey];
    const known = SCHEMA_KEYS.has(childKey) || ANNOTATION_KEYS.has(childKey) || PROSE_KEYS.has(childKey) || TOOL_KEYS.has(childKey);
    if (namesAreIds || !known) acc.identifiers.push(childKey);
    walkTree(child, childKey, depth + 1, acc);
  }
}

function inspectEntry(entry) {
  const acc = { prose: [], identifiers: [], incomplete: false, odd: false, nodes: 0 };
  if (entry && (entry.schema_truncated === true || entry.description_truncated === true || entry.text_untrusted === true)) acc.incomplete = true;
  walkTree(entry, 'tool', 0, acc);
  return acc;
}

function nameIsAllowlisted(name, tokens) {
  if (SAFE_READ_NAMES.has(String(name || '').toLowerCase())) return true;
  if (!tokens.length) return false;
  if (tokens.some(token => /\d/.test(token))) return false;
  if (tokens.some(token => DUAL_USE.has(token))) return false;
  if (tokens.some(token => !READ.has(token) && !NOUNS.has(token))) return false;
  const verbs = tokens.filter(token => READ.has(token) && !NOUNS.has(token));
  return verbs.length === 1;
}

const IRREGULAR = Object.freeze({
  paid: 'pay', sent: 'send', wrote: 'write', written: 'write', ran: 'run',
});

function knownVerb(token) {
  return DESTRUCTIVE.has(token) || WRITE.has(token) || READ.has(token) || EXTRA_VERBS.has(token);
}

function lemma(token) {
  if (IRREGULAR[token]) return IRREGULAR[token];
  if (knownVerb(token)) return token;
  const candidates = [];
  if (token.length > 5 && token.endsWith('ing')) {
    const stem = token.slice(0, -3);
    candidates.push(stem, `${stem}e`);
    if (/(.)\1$/.test(stem)) candidates.push(stem.slice(0, -1));
  }
  if (token.length > 4 && token.endsWith('ed')) {
    const stem = token.slice(0, -2);
    candidates.push(stem, `${stem}e`);
    if (/(.)\1$/.test(stem)) candidates.push(stem.slice(0, -1));
  }
  if (token.length > 4 && token.endsWith('es')) candidates.push(token.slice(0, -2), token.slice(0, -1));
  if (token.length > 3 && token.endsWith('s')) candidates.push(token.slice(0, -1));
  for (const candidate of candidates) {
    if (knownVerb(candidate)) return candidate;
  }
  return token;
}

function sanitizeToolName(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 120);
}

function finishEvidence(text) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (!clean || SECRET.test(clean)) return 'Evidence omitted because it matched a secret pattern.';
  return clean.slice(0, 240);
}

function publicName(name) {
  if (SECRET.test(` ${name}`)) return 'redacted';
  return name;
}

function maxTier(left, right) {
  if (!left) return right || null;
  if (!right) return left;
  return RANK[left] >= RANK[right] ? left : right;
}

function bestFloor(floors) {
  let best = null;
  for (const floor of floors) {
    if (!floor) continue;
    if (!best || RANK[floor.tier] > RANK[best.tier]) best = floor;
  }
  return best;
}

function catalogRoles(inference) {
  const roles = new Set();
  if (!inference) return roles;
  for (const role of Object.values(inference.capabilityRoles || {})) {
    if (typeof role === 'string' && role) roles.add(role);
  }
  for (const entry of inference.inferences || []) {
    if (!entry || entry.grade !== 'allowlist' || typeof entry.label !== 'string') continue;
    const hit = matchIdentity(entry.label);
    if (hit && hit.role) roles.add(hit.role);
  }
  return roles;
}

function isLocalCommand(server) {
  return typeof server.command === 'string' && server.command.trim().length > 0;
}

function claimsReadOnly(server, tool) {
  const url = typeof server.url === 'string' ? server.url : (typeof server.endpoint === 'string' ? server.endpoint : '');
  if (/[?&](?:read_only|readonly)=(?:true|1)\b/i.test(url)) return true;
  const args = Array.isArray(server.args) ? server.args : [];
  if (args.some(arg => typeof arg === 'string' && /^--read-?only(?:=(?:true|1))?$/i.test(arg))) return true;
  if (tool && tool.readOnly === true) return true;
  const annotations = tool && tool.annotations;
  if (annotations && typeof annotations === 'object' && annotations.readOnlyHint === true) return true;
  return false;
}

function verbTier(tokens) {
  let best = null;
  for (const token of tokens) {
    const word = lemma(token);
    if (DESTRUCTIVE.has(word)) best = 'destructive';
    else if (WRITE.has(word)) best = maxTier(best, 'write');
    else if (READ.has(word)) best = maxTier(best, 'read');
  }
  return best;
}

function isSqlToken(token) {
  const word = lemma(token);
  return token === 'query' || token === 'sql' || word === 'query' || word === 'sql';
}

/** query and sql are not read. On a database they are write. Elsewhere the weak floors must not raise them. */
function nameTier(tokens, database) {
  const bareSql = tokens.some(isSqlToken) && !tokens.some(token => {
    if (isSqlToken(token)) return false;
    const word = lemma(token);
    return DESTRUCTIVE.has(word) || WRITE.has(word) || READ.has(word);
  });
  if (bareSql) return { tier: database ? 'write' : null, hold: !database };
  return { tier: verbTier(tokens), hold: false };
}

function isDatabase(server, roles, serverName) {
  if ([...roles].some(role => DATABASE_ROLES.has(role))) return true;
  const parts = [serverName];
  if (server && typeof server === 'object') {
    for (const key of ['command', 'url', 'endpoint', 'uri']) {
      if (typeof server[key] === 'string') parts.push(server[key]);
    }
    if (Array.isArray(server.args)) parts.push(...server.args.filter(arg => typeof arg === 'string'));
  }
  return DATABASE_NAME.test(parts.join(' '));
}

/** Description text may raise a tier. It never assigns read and it is not copied into evidence. */
function descriptionTier(description) {
  if (typeof description !== 'string' || !description.trim()) return null;
  let best = null;
  for (const token of tokenize(description)) {
    const word = lemma(token);
    if (DESTRUCTIVE.has(word)) best = 'destructive';
    else if (WRITE.has(word)) best = maxTier(best, 'write');
  }
  return best;
}

function strongGrade(grades, capability) {
  const grade = grades[capability];
  return grade === 'observed' || grade === 'allowlist';
}

function commandFloor(inference, roles) {
  const grades = (inference && inference.capabilityGrades) || {};
  if ([...roles].some(role => COMMAND_ROLES.has(role)) || strongGrade(grades, 'shell_access') || strongGrade(grades, 'code_execution')) {
    return { tier: 'destructive', reason: 'this server runs on the computer and can run commands or code.' };
  }
  return null;
}

function weakFloors(server, inference, roles, local) {
  const floors = [];
  if (roles.has('payment')) {
    floors.push({ tier: 'destructive', reason: 'the catalog role is payment, so a tool without its own action is treated as destructive.' });
  }
  if (roles.has('email') || roles.has('saas-message')) {
    floors.push({ tier: 'write', reason: 'the catalog role can send messages, so a tool without its own action is treated as write.' });
  }
  if (!local) return floors;
  const scope = inference && inference.filesystemScope;
  const filesystem = roles.has('files') || roles.has('files-scoped') || roles.has('files-broad') || scope === 'root' || scope === 'home' || scope === 'scoped';
  if (filesystem && (scope === 'root' || scope === 'home' || roles.has('files-broad'))) {
    floors.push({ tier: 'destructive', reason: 'this server runs on the computer and the filesystem grant covers the root or the home directory.' });
  } else if (filesystem) {
    floors.push({ tier: 'write', reason: 'this server runs on the computer and can change files.' });
  }
  if (roles.has('data-local') || (local && roles.has('data'))) {
    floors.push({ tier: 'write', reason: 'this server runs on the computer and can change a database.' });
  }
  if (roles.has('source') || roles.has('source-local')) {
    floors.push({ tier: 'write', reason: 'this server runs on the computer and can change source files.' });
  }
  if (roles.has('browser')) {
    floors.push({ tier: 'write', reason: 'this server runs on the computer and can drive a browser.' });
  }
  return floors;
}

function toolEntries(list) {
  if (!Array.isArray(list)) return [];
  const entries = [];
  for (const entry of list) {
    if (typeof entry === 'string') {
      if (entry.trim()) entries.push({ name: entry.trim() });
      continue;
    }
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const raw = typeof entry.name === 'string' ? entry.name : (typeof entry.id === 'string' ? entry.id : '');
      if (raw.trim()) entries.push(entry);
    }
  }
  return entries;
}

function blocked(name, evidence, highReach, highReachEvidence) {
  return {
    name,
    action_tier: 'unknown',
    action_tier_label: 'needs review',
    action_tier_evidence: finishEvidence(evidence),
    auto_allowable: false,
    high_reach: highReach === true,
    ...(highReachEvidence ? { high_reach_evidence: highReachEvidence } : {}),
  };
}

function labelOne(entry, context) {
  const rawName = String(typeof entry.name === 'string' && entry.name.trim() ? entry.name : (typeof entry.id === 'string' ? entry.id : '')).trim();
  const identity = prepareToolName(rawName);
  if (!identity.name) return null;
  if (identity.secret) {
    return blocked(identity.name, 'Tool name redacted because it matched a secret pattern.');
  }
  if (!identity.plain) {
    return blocked(identity.name, 'The tool name contained hidden or unusual characters, so it needs review and is not auto-allowable.');
  }
  const safeName = identity.name;
  const shown = publicName(safeName);
  const nameIncomplete = rawName.length > NAME_READ_LIMIT;
  const tokens = tokenizeName(rawName.slice(0, TEXT_HARD_MAX));
  const named = nameTier(tokens, context.database);
  const fromName = named.tier;
  const inspected = inspectEntry(entry);
  if (nameIncomplete || rawName.length > TEXT_HARD_MAX) inspected.incomplete = true;
  const texts = inspected.prose.concat(inspected.identifiers);
  const fromDescription = descriptionTier(texts.join(' '));
  const annotations = entry.annotations && typeof entry.annotations === 'object' ? entry.annotations : {};
  const destructiveHint = annotations.destructiveHint === true;
  let tier = fromName;
  if (fromDescription) tier = maxTier(tier, fromDescription);
  let raised = false;
  let reason = null;
  if (!tier) {
    const floor = named.hold
      ? (context.local ? context.commandFloor : null)
      : bestFloor(context.local ? [context.commandFloor, ...context.weak] : context.weak);
    if (floor) {
      tier = floor.tier;
      raised = true;
      reason = floor.reason;
    } else if (named.hold) {
      tier = 'unknown';
      raised = true;
      reason = 'query and sql are not treated as read, so this needs review and is not auto-allowable.';
    } else {
      tier = 'unknown';
    }
  } else if (context.local && context.commandFloor && RANK[context.commandFloor.tier] > RANK[tier]) {
    tier = context.commandFloor.tier;
    raised = true;
    reason = context.commandFloor.reason;
  }
  if (!TIERS.includes(tier)) tier = 'unknown';
  if (context.roles.has('payment') && (tier === 'read' || tier === 'unknown')) {
    tier = 'write';
    raised = true;
    reason = 'the catalog role is payment, so this tool is at least write and not auto-allowable.';
  }
  if (destructiveHint) {
    tier = 'destructive';
    raised = true;
    reason = 'the annotation destructiveHint is set, so this tool is destructive and not auto-allowable.';
  }
  const nameOk = nameIsAllowlisted(rawName.slice(0, TEXT_HARD_MAX), tokens);
  const descriptionOk = inspected.prose.every(descriptionConfirmed) && inspected.identifiers.every(identifierOk);
  if (tier === 'read' && (!nameOk || !descriptionOk)) {
    tier = 'unknown';
    raised = true;
    reason = 'it is not on the read list, so this needs review and is not auto-allowable.';
  }
  if (tier === 'read' && (inspected.incomplete || inspected.odd)) {
    tier = 'unknown';
    raised = true;
    reason = inspected.odd
      ? 'the tool text was not a plain string tree, so this needs review and is not auto-allowable.'
      : 'the labeler did not inspect the whole tool text, so this needs review and is not auto-allowable.';
  }
  const secretName = tokens.some(token => SECRET_NAME.has(token));
  const credentialServer = context.roles.has('credential');
  const highReach = credentialServer || secretName;
  let highReachEvidence = '';
  if (highReach && credentialServer && tier === 'unknown') {
    highReachEvidence = 'The catalog role is credential, so this tool is high reach and needs review. It is not auto-allowable.';
  } else if (highReach && credentialServer) {
    highReachEvidence = 'The catalog role is credential, so this tool is high reach and not auto-allowable.';
  } else if (highReach && tier === 'unknown') {
    highReachEvidence = 'The tool name matches a secrets word on a word boundary, so this is high reach and needs review. It is not auto-allowable.';
  } else if (highReach) {
    highReachEvidence = 'The tool name matches a secrets word on a word boundary, so this is high reach and not auto-allowable.';
  }
  const parts = [];
  if (tier === 'unknown' && inspected.odd) parts.push('Tool text was not a plain value.');
  if (tier === 'unknown' && inspected.incomplete) parts.push('Tool text was not fully inspected.');
  if (tier === 'unknown' && !nameOk) parts.push('Name not fully recognized.');
  if (tier === 'unknown' && !descriptionOk) parts.push('Description not confirmed read only.');
  if (fromName) parts.push(`Tool name ${shown} matches ${fromName}.`);
  else parts.push(`Tool name ${shown} has no clear action.`);
  if (fromDescription) parts.push(`The tool description names a ${fromDescription} action and was not copied here.`);
  if (context.readOnly) parts.push('A read-only flag is present and was not used to set or lower the tier.');
  if (raised && reason) parts.push(`Raised to ${tier} because ${reason}`);
  else if (tier === 'unknown') parts.push('Evidence is too weak to call it read.');
  if (highReachEvidence) parts.push(highReachEvidence);
  const openWorld = annotations.openWorldHint === true;
  const autoAllowable = tier === 'read'
    && !highReach
    && !context.database
    && identity.plain
    && safeName === rawName
    && !inspected.incomplete
    && !inspected.odd
    && nameOk
    && descriptionOk
    && !openWorld
    && !destructiveHint
    && !context.roles.has('payment');
  return {
    name: safeName,
    action_tier: tier,
    action_tier_label: actionTierLabel(tier),
    action_tier_evidence: finishEvidence(parts.join(' ')),
    auto_allowable: autoAllowable,
    high_reach: highReach,
    ...(highReachEvidence ? { high_reach_evidence: highReachEvidence } : {}),
  };
}

/**
 * Label every tool already listed on one server.
 * `inference` is the existing capability result. Pass it in. This function
 * does not re-run discovery and does not execute `server.command`.
 */
function labelServerTools(_name, server, inference) {
  const spec = server && typeof server === 'object' ? server : {};
  const roles = catalogRoles(inference);
  const local = isLocalCommand(spec);
  const command = local ? commandFloor(inference, roles) : null;
  const weak = weakFloors(spec, inference, roles, local);
  const seen = new Set();
  const tools = [];
  for (const entry of toolEntries(spec.tools)) {
    const labeled = labelOne(entry, {
      roles,
      local,
      database: isDatabase(spec, roles, _name),
      commandFloor: command,
      weak,
      readOnly: claimsReadOnly(spec, entry),
    });
    if (!labeled || !labeled.name || seen.has(labeled.name)) continue;
    seen.add(labeled.name);
    tools.push(labeled);
  }
  return tools;
}

module.exports = {
  TIERS,
  TIER_LABEL,
  NOT_AUTO_ALLOWABLE,
  LIVE_INSPECT,
  isAutoAllowable,
  actionTierLabel,
  labelServerTools,
  DUAL_USE,
  SAFE_READ_NAMES,
};
