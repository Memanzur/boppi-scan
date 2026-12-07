/**
 * Hosted production classification for one MCP server config.
 *
 * This does not decide read, write, or destructive. Action tiers do that.
 * It only records whether the server reaches a hosted production system,
 * whether that target is test or staging, and whether a credential is
 * itself writable. Values are not returned. Callers see enums only.
 *
 * The read-only flag here is the same flag readOnlyScope and action tier
 * labeling already recognize. A tool list is not a read-only flag: tiers
 * decide that list.
 */
'use strict';
const net = require('net');
const { normalizeHost, isLoopbackHost } = require('./mcpCatalog');
const { valueIsPresent } = require('./discovery/secrets');

const NONPROD = /(?:^|[^a-z0-9])(?:staging|stage|test|testing|dev|development|local|localhost|preview|sandbox|qa|uat|demo)(?:[^a-z0-9]|$)/i;
const PROD_WORD = /(?:^|[^a-z0-9])(?:prod|production)(?:[^a-z0-9]|$)/i;
const STRIPE_KEY = /(?:^|[^A-Za-z0-9])(sk|rk|pk)_(live|test)_/i;
const SUPABASE_SECRET = /(?:^|[^A-Za-z0-9])sb_secret_/i;
const SUPABASE_PUBLISHABLE = /(?:^|[^A-Za-z0-9])sb_publishable_/i;
const SERVICE_ROLE_NAME = /service[_-]?role|supabase[_-]?secret/i;
const MANAGED_DB_SUFFIXES = Object.freeze([
  '.supabase.co',
  '.neon.tech',
  '.rds.amazonaws.com',
  '.rds.amazonaws.com.cn',
  '.postgres.database.azure.com',
  '.mysql.database.azure.com',
  '.mongodb.net',
  '.planetscale.com',
  '.psdb.cloud',
  '.cockroachlabs.cloud',
  '.render.com',
]);
const EMPTY_WRITE = new Set(['payment', 'billing', 'supabase', 'database']);

function explicitReadOnly(spec) {
  const url = spec && typeof spec.url === 'string' ? spec.url : (spec && typeof spec.endpoint === 'string' ? spec.endpoint : '');
  if (/[?&](?:read_only|readonly)=(?:true|1)\b/i.test(url)) return true;
  const args = spec && Array.isArray(spec.args) ? spec.args : [];
  return args.some(arg => typeof arg === 'string' && /^--read-?only(?:=(?:true|1))?$/i.test(arg));
}

function jwtRole(value) {
  if (typeof value !== 'string') return null;
  const parts = value.trim().split('.');
  if (parts.length < 2 || parts[1].length < 4) return null;
  const body = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  const pad = body + '='.repeat((4 - (body.length % 4)) % 4);
  let json;
  try { json = JSON.parse(Buffer.from(pad, 'base64').toString('utf8')); } catch (_) { return null; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  return typeof json.role === 'string' ? json.role : null;
}

function noteStripe(bucket, value) {
  if (!valueIsPresent(value)) return;
  const match = String(value).match(STRIPE_KEY);
  if (!match) return;
  const kind = match[1].toLowerCase();
  const mode = match[2].toLowerCase();
  if (kind === 'pk') return;
  bucket.saw = true;
  if (kind === 'sk' && mode === 'live') bucket.liveSecret = true;
  else if (kind === 'sk' && mode === 'test') bucket.test = true;
  else if (kind === 'rk' && mode === 'live') bucket.restrictedLive = true;
  else if (mode === 'test') bucket.test = true;
}

function noteSupabase(bucket, name, value) {
  if (!valueIsPresent(value)) return;
  if (STRIPE_KEY.test(value)) return;
  const role = jwtRole(value);
  if (SUPABASE_SECRET.test(value) || role === 'service_role') bucket.write = true;
  else if (SUPABASE_PUBLISHABLE.test(value) || role === 'anon' || role === 'authenticated') bucket.readable = true;
  else if (name && SERVICE_ROLE_NAME.test(name)) bucket.write = true;
}

function addHost(set, value) {
  if (typeof value !== 'string' || !value.trim()) return;
  const text = value.trim();
  const fromUrl = text.match(/[a-z][a-z0-9+.-]*:\/\/([^/\s]+)/i);
  if (fromUrl) {
    let host = fromUrl[1];
    const at = host.lastIndexOf('@');
    if (at !== -1) host = host.slice(at + 1);
    host = host.replace(/:\d+$/, '');
    const normalized = normalizeHost(host);
    if (normalized) set.add(normalized);
    return;
  }
  const bare = normalizeHost(text);
  if (!bare || !bare.includes('.')) return;
  if (MANAGED_DB_SUFFIXES.some(suffix => bare.endsWith(suffix))) set.add(bare);
}

function hostsOf(spec) {
  const set = new Set();
  if (!spec || typeof spec !== 'object') return [];
  addHost(set, spec.url);
  addHost(set, spec.endpoint);
  if (Array.isArray(spec.args)) for (const arg of spec.args) addHost(set, arg);
  return [...set];
}

function projectRefOf(spec) {
  const raw = spec && (typeof spec.url === 'string' ? spec.url : (typeof spec.endpoint === 'string' ? spec.endpoint : ''));
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.searchParams.get('project_ref') || url.searchParams.get('projectRef') || '';
  } catch (_) {
    return '';
  }
}

function roleSet(roles) {
  return new Set(Object.values(roles || {}).filter(role => typeof role === 'string' && role));
}

/**
 * @returns {null | { class: string, family: string, credential: string, empty: string }}
 * class is hosted, read-only, test, or ambiguous.
 * credential is write, none, or ambiguous.
 * empty is write when an empty tool list on this family is treated as writable.
 */
function classifyHostedProduction(name, spec, roles, catalogIds) {
  const server = spec && typeof spec === 'object' ? spec : {};
  const ids = catalogIds instanceof Set ? catalogIds : new Set(catalogIds || []);
  const known = roleSet(roles);
  const hosts = hostsOf(server);
  const ref = projectRefOf(server);
  const stripe = { saw: false, liveSecret: false, test: false, restrictedLive: false };
  const supabaseCred = { write: false, readable: false };
  if (server.env && typeof server.env === 'object' && !Array.isArray(server.env)) {
    for (const [key, value] of Object.entries(server.env)) {
      if (typeof value !== 'string') continue;
      noteStripe(stripe, value);
      noteSupabase(supabaseCred, key, value);
    }
  }
  if (server.headers && typeof server.headers === 'object' && !Array.isArray(server.headers)) {
    for (const [key, value] of Object.entries(server.headers)) {
      if (typeof value !== 'string') continue;
      noteStripe(stripe, value);
      noteSupabase(supabaseCred, key, value);
    }
  }
  if (Array.isArray(server.args)) {
    for (const value of server.args) noteStripe(stripe, value);
  }

  const hostIs = exact => hosts.some(host => host === exact);
  const managedDb = hosts.some(host => !isLoopbackHost(host) && net.isIP(host) === 0 && (MANAGED_DB_SUFFIXES.some(suffix => host.endsWith(suffix)) || PROD_WORD.test(host)));
  const remoteIp = hosts.length > 0 && hosts.every(host => net.isIP(host) !== 0) && hosts.some(host => !isLoopbackHost(host));
  const dataRole = known.has('data') || known.has('data-local');
  const supabaseHost = hostIs('mcp.supabase.com') || hosts.some(host => host.endsWith('.supabase.co'));
  const payment = known.has('payment') || ids.has('stripe') || hostIs('mcp.stripe.com') || hostIs('api.stripe.com') || stripe.liveSecret || stripe.test || stripe.restrictedLive;
  const supabase = ids.has('supabase') || supabaseHost || supabaseCred.write;
  const database = dataRole && (managedDb || remoteIp);
  const cloud = ids.has('azure') || hostIs('management.azure.com');
  const billing = hostIs('billing.stripe.com');

  let family = null;
  if (supabase) family = 'supabase';
  else if (payment) family = 'payment';
  else if (billing) family = 'billing';
  else if (database) family = 'database';
  else if (cloud) family = 'cloud-admin';
  if (!family) return null;

  const marked = [name, server.url || '', server.endpoint || '', ref, ...hosts].some(part => NONPROD.test(String(part || '')));
  const credential = stripe.liveSecret || supabaseCred.write ? 'write' : (stripe.restrictedLive ? 'ambiguous' : 'none');
  let productionClass = 'hosted';
  if ((stripe.test && !stripe.liveSecret) || marked) productionClass = 'test';
  else if (stripe.restrictedLive && !stripe.liveSecret) productionClass = 'ambiguous';
  else if (credential === 'write') productionClass = 'hosted';
  else if (explicitReadOnly(server)) productionClass = 'read-only';
  else if (remoteIp && family === 'database' && !managedDb) productionClass = 'ambiguous';

  return {
    class: productionClass,
    family,
    credential,
    empty: productionClass === 'hosted' && EMPTY_WRITE.has(family) ? 'write' : 'none',
  };
}

module.exports = { classifyHostedProduction, explicitReadOnly, MANAGED_DB_SUFFIXES };
