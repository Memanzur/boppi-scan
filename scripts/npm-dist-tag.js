#!/usr/bin/env node
/**
 * npm dist-tag for a package version.
 *
 * A prerelease suffix (a hyphen after MAJOR.MINOR.PATCH) publishes as `beta`.
 * Every other semver version publishes as `latest`. Build metadata (+...) is
 * ignored. This script is the classifier the release workflow calls. It never
 * returns `latest` for a prerelease, so a beta publish does not move `latest`.
 */
'use strict';

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(.*)$/;
const PRERELEASE = /^-(?:0|[1-9A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9A-Za-z-][0-9A-Za-z-]*))*$/;

function distTag(version) {
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('version must be a non-empty string');
  }
  const withoutBuild = version.split('+', 1)[0];
  const match = SEMVER.exec(withoutBuild);
  if (!match) throw new Error(`not a semver version: ${version}`);
  const suffix = match[4];
  if (suffix === '') return 'latest';
  if (PRERELEASE.test(suffix)) return 'beta';
  throw new Error(`not a semver version: ${version}`);
}

/** Flags after `npm publish`. A prerelease gets `--tag beta` and never `--tag latest`. */
function publishFlags(version) {
  const tag = distTag(version);
  const flags = ['--provenance', '--access', 'public'];
  if (tag === 'beta') flags.push('--tag', 'beta');
  return flags;
}

/** Extra flags for `gh release create`. A prerelease is marked --prerelease. */
function releaseFlags(version) {
  return distTag(version) === 'beta' ? ['--prerelease'] : [];
}

/**
 * workflow_dispatch stays a dry run unless the input is explicit false.
 * Boolean false and the string "false" are the only real-publish values.
 * Anything else (true, "true", empty, null, unexpected) is a dry run, so a
 * mistaken comparison cannot publish. A tag push is not a dispatch.
 */
function shouldDryRun(eventName, dryRunInput) {
  if (eventName !== 'workflow_dispatch') return false;
  return dryRunInput !== false && dryRunInput !== 'false';
}

function printLines(lines) {
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
}

function usage() {
  return 'usage: npm-dist-tag.js [--publish-flags|--release-flags] <version>';
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let mode = 'tag';
  const positional = [];
  for (const arg of args) {
    if (arg === '--publish-flags') mode = 'publish';
    else if (arg === '--release-flags') mode = 'release';
    else if (arg === '--help' || arg === '-h') {
      process.stdout.write(usage() + '\n');
      process.exit(0);
    } else if (arg.startsWith('-')) {
      process.stderr.write(`unknown argument: ${arg}\n${usage()}\n`);
      process.exit(2);
    } else positional.push(arg);
  }
  const version = positional[0] || require('../package.json').version;
  try {
    if (mode === 'publish') printLines(publishFlags(version));
    else if (mode === 'release') printLines(releaseFlags(version));
    else process.stdout.write(distTag(version) + '\n');
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}

module.exports = { distTag, publishFlags, releaseFlags, shouldDryRun };
