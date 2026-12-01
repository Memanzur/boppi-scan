#!/usr/bin/env node
/** Dist-tag for npm publish, and the CLI version read from package.json. */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { distTag, publishFlags, releaseFlags } = require('../scripts/npm-dist-tag');
const pkg = require('../package.json');
const cli = require('../src/cli/boppi');

let passed = 0;
let failed = 0;
function ok(name, condition) {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`); }
}
function section(name) { console.log(`\n── ${name} ──`); }

function throws(version) {
  try {
    distTag(version);
    return false;
  } catch (error) {
    return error instanceof Error && /semver|non-empty/.test(error.message);
  }
}

section('dist-tag');
const betaVersions = ['0.6.0-beta.0', '0.6.0-beta.1', '1.0.0-rc.1', '1.0.0-0', '1.2.3-beta', '1.0.0-beta.0+exp.sha.5114f85'];
const latestVersions = ['0.5.0', '0.6.0', '1.2.3', '10.20.30', '1.0.0+exp.sha.5114f85'];
for (const version of betaVersions) ok(`${version} is beta`, distTag(version) === 'beta');
for (const version of latestVersions) ok(`${version} is latest`, distTag(version) === 'latest');
for (const version of ['', '1.2', '1.2.3-', '01.2.3', 'v0.6.0', 'v0.6.0-beta.0', '1.2.3.4', 'not-a-version']) {
  ok(`${JSON.stringify(version)} is rejected`, throws(version));
}
ok('package.json version has a dist-tag', distTag(pkg.version) === (pkg.version.includes('-') ? 'beta' : 'latest'));

section('publish flags never move latest for a prerelease');
for (const version of betaVersions) {
  const flags = publishFlags(version);
  ok(`${version} publishes with --tag beta`, flags.includes('--tag') && flags[flags.indexOf('--tag') + 1] === 'beta' && !flags.includes('latest'));
  ok(`${version} GitHub release is a prerelease`, releaseFlags(version).join(' ') === '--prerelease');
}
for (const version of latestVersions) {
  const flags = publishFlags(version);
  ok(`${version} publishes as latest with no --tag`, flags.includes('--provenance') && flags.includes('--access') && flags.includes('public') && !flags.includes('--tag') && !flags.includes('beta') && !flags.includes('latest'));
  ok(`${version} GitHub release is not a prerelease`, releaseFlags(version).length === 0);
}

section('release workflow uses the same classifier');
const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/release.yml'), 'utf8');
ok('workflow calls scripts/npm-dist-tag.js', workflow.includes('node scripts/npm-dist-tag.js'));
ok('workflow_dispatch dry_run defaults to true', /dry_run:[\s\S]{0,240}default:\s*true/.test(workflow));
ok('dry run publishes with --dry-run', workflow.includes('npm publish --dry-run'));
ok('prerelease publish uses --tag beta', workflow.includes('--tag beta'));
ok('prerelease GitHub release uses --prerelease', workflow.includes('--prerelease'));
ok('workflow never passes --tag latest', !workflow.includes('--tag latest'));

const script = path.join(__dirname, '../scripts/npm-dist-tag.js');
const betaOut = spawnSync(process.execPath, [script, '0.6.0-beta.0'], { encoding: 'utf8' });
const latestOut = spawnSync(process.execPath, [script, '0.6.0'], { encoding: 'utf8' });
const badOut = spawnSync(process.execPath, [script, 'nope'], { encoding: 'utf8' });
ok('script prints beta', betaOut.status === 0 && betaOut.stdout === 'beta\n');
ok('script prints latest', latestOut.status === 0 && latestOut.stdout === 'latest\n');
ok('script rejects an invalid version', badOut.status === 1 && badOut.stdout === '');

section('CLI version comes from package.json');
ok('exported VERSION matches package.json', cli.VERSION === pkg.version);
const versionArgs = ['--version', '-v'];
for (const arg of versionArgs) {
  const result = spawnSync(process.execPath, [path.join(__dirname, '../bin/boppi.js'), arg], { encoding: 'utf8' });
  ok(`${arg} prints package.json and exits 0`, result.status === 0 && result.stdout === `${pkg.version}\n` && result.stderr === '');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
