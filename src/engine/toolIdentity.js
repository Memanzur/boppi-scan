/**
 * Shared tool-name normalization for labeling and for the names that are stored.
 * NFKC first. If dropping hidden, combining, variation, format, bidi, or any
 * other non-ASCII character changes the name, the labeler must not trust it.
 * Secret-shaped names are replaced before they can reach a report.
 */
'use strict';

const REDACTED_TOOL_NAME = '[redacted-tool-name]';
const TOOL_SECRET = /(?:^|[^A-Za-z0-9])(?:gh[pousr]_|github_pat_|xox[abprs]-|sk-)[A-Za-z0-9_-]{8,}|(?:^|[^A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}|-----BEGIN[\s-]*[A-Z0-9 ]*PRIVATE[\s-]*KEY[\s-]*-----|BEGIN[A-Z]*PRIVATEKEY/i;

function looksLikeToolSecret(value) {
  const raw = String(value || '');
  return TOOL_SECRET.test(raw) || TOOL_SECRET.test(raw.replace(/\s+/g, ''));
}

function isRemovedChar(cp) {
  if (cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp <= 0x9f)) return true;
  if (cp >= 0xfe00 && cp <= 0xfe0f) return true;
  if (cp >= 0xe0100 && cp <= 0xe01ef) return true;
  if (cp >= 0x202a && cp <= 0x202e) return true;
  if (cp >= 0x2066 && cp <= 0x2069) return true;
  return cp > 0x7f;
}

function prepareToolName(raw) {
  const original = String(raw || '').trim();
  if (!original) return { name: '', secret: false, plain: false, cleaned: '' };
  const normalized = original.normalize('NFKC');
  const chars = [...normalized];
  const cleaned = chars.filter(ch => !isRemovedChar(ch.codePointAt(0))).join('');
  if (looksLikeToolSecret(original) || looksLikeToolSecret(normalized) || looksLikeToolSecret(cleaned)) {
    return { name: REDACTED_TOOL_NAME, secret: true, plain: false, cleaned: '' };
  }
  const plain = /^[A-Za-z0-9_.-]+$/.test(original);
  if (plain) return { name: original.slice(0, 120), secret: false, plain: true, cleaned: original.slice(0, 120) };
  const ascii = cleaned.replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 120);
  return { name: ascii || '[unusual-tool-name]', secret: false, plain: false, cleaned: ascii };
}

module.exports = { REDACTED_TOOL_NAME, looksLikeToolSecret, prepareToolName };
