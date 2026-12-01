/**
 * Shared tool-name normalization for labeling and for the names that are stored.
 * NFKC, then strip Unicode format characters, then decide if leftover non-ASCII
 * letters make the name untrustworthy. Secret-shaped names are replaced before
 * they can reach a report.
 */
'use strict';

const REDACTED_TOOL_NAME = '[redacted-tool-name]';
const TOOL_SECRET = /(?:^|[^A-Za-z0-9])(?:gh[pousr]_|github_pat_|xox[abprs]-|sk-)[A-Za-z0-9_-]{8,}|(?:^|[^A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}|-----BEGIN[\s-]*[A-Z0-9 ]*PRIVATE[\s-]*KEY[\s-]*-----|BEGIN[A-Z]*PRIVATEKEY/i;

function looksLikeToolSecret(value) {
  const raw = String(value || '');
  return TOOL_SECRET.test(raw) || TOOL_SECRET.test(raw.replace(/\s+/g, ''));
}

function prepareToolName(raw) {
  const original = String(raw || '').trim();
  if (!original) return { name: '', secret: false, confusable: false, source: '' };
  if (looksLikeToolSecret(original)) {
    return { name: REDACTED_TOOL_NAME, secret: true, confusable: false, source: '' };
  }
  const normalized = original.normalize('NFKC').replace(/\p{Cf}/gu, '');
  const lettersOutsideAscii = normalized.replace(/[\u0000-\u007f]/g, '');
  const confusable = /\p{L}/u.test(lettersOutsideAscii);
  const name = normalized.replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 120);
  return { name, secret: false, confusable, source: normalized };
}

module.exports = { REDACTED_TOOL_NAME, looksLikeToolSecret, prepareToolName };
