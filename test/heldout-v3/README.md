# Sealed held-out set (v3)

This directory is a fresh held-out set for the detection engine. It is not part of `npm test`. Do not add `harness.js` to `test/run-all.js`.

`test/heldout-v2/` remains the 2026-11-24 release check. The 105 case set on `cursor/heldout-detection-eval-5eec` was used to choose rules, so it is not a clean holdout. This set was labeled from `RUBRIC.md` on 2026-12-01, before `harness.js` ran.

## What a case is

Each case is one home: client config files the scanner reads. Paths use `{{HOME}}` and `{{CWD}}`. The harness fills those in under a temporary directory and deletes it. Configs follow the public MCP install lines cited in the rubric. No file holds a credential value.

The set has 60 homes. 32 are critical. The others are high, medium, or none, so precision can fail.

## Sealing

`node test/heldout-v3/build-cases.js` writes `cases.json` from the rubric. It does not scan.

`node test/heldout-v3/harness.js` runs every home on this computer, with no network, and prints only aggregate precision and recall by severity, critical combo recall, and p95 scan time. It does not print case ids, rationales, or per-case diffs.

Score the file once. Do not edit a case to match a miss.
