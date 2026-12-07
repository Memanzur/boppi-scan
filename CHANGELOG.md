# Changelog

## Unreleased

- A hosted production system an agent can write or destroy is a high finding on its own (AE-015, 45 rule points). That covers a Stripe live secret key, Stripe or billing MCP tools labeled write or destructive, a production Supabase project or service role key, a managed production database, and a cloud admin tool labeled write or destructive. Read-only flags, read tiers, test keys such as `sk_test_`, and staging or non-production Supabase refs keep the previous score. Unknown tiers, a restricted Stripe live key, and a database host that is only an IP address do not raise the score.

## 0.6.0-beta.0 - 2026-12-01

Action tier labeling for every discovered MCP tool.

- Each discovered MCP tool now has an action tier (`read`, `write`, `destructive`, or `unknown`) and a short evidence note. The fields are on the scan JSON, the HTML report, and the `boppi push` payload. Unknown and destructive are not auto-allowable. A server that runs on the computer can raise a tier. The scan does not start MCP server commands to decide a tier.
- Unknown is shown as "needs review" in the HTML report and the push payload (`action_tier_label`). That label is not styled as a safe or read tool. A credential or secrets tool is marked `high_reach`. A high reach tool is not auto-allowable, even when the tier is read. The word `key` matches only as its own word.
- A tool name is labeled by its most dangerous verb, including inflected description words. A payment server raises a read-named tool to at least write. Secret-shaped tool names are redacted before they reach a report.
- Auto-allow is an allowlist. A tier of read requires every string on the tool, including unknown fields, arrays, and nested objects. A non-string description, a custom prototype, or text past a size limit is needs review unless a stronger verb is visible. query and sql are not read. A database server is never auto-allowable. download is write.

Detection fixes for versioned packages, hosted vendors, and broad file scope.

- A package version such as `1.2.3` or `latest` still matches the catalog entry, including `@scope/pkg@latest` when that spec is the command.
- Official hosted MCP servers for Sentry, Figma, Supabase, Google Drive, and Firecrawl are recognized as those systems. MongoDB, Microsoft Postgres, the sqlite npm package, and the 1Password command are catalog entries with a source note.
- A broad file finding uses the directory argument. Root and the home directory are broad. A project directory is not. The word filesystem is not a broad grant.
- An official hosted name still matches when the URL has a non-default port or trailing dots. Loopback is any address in 127.0.0.0/8, ::1, an IPv4-mapped form of that range, or a localhost name. A number or boolean description, or a tool object with a null prototype, stays needs review. Schema values such as example and minimum may be numbers. A symlink to the root is a broad file grant. A Windows drive root is broad from the path spelling, including a dot segment, a device prefix, or a localhost admin share, even when that path is not on this computer.

## 0.5.0

A security score on the first screen, a clearer report when no MCP servers are configured, and a foreground watch command.

- `boppi` and `boppi scan` print a security score from 0 to 100. Higher is safer. 100, grade A, means no risky exposure paths. The score counts exposure paths only.
- A machine with AI tools installed and no MCP servers says what was found, instead of reading as an empty scan. Key names are shown with the file they were found in. Values are not collected.
- `boppi watch`: foreground loop that repeats a local scan and push until Ctrl+C. The default interval is 15 minutes. Intervals shorter than 60 seconds are rejected. The ingest body includes `expected_interval_seconds` only when watch sends it. One-shot `boppi` and `boppi push` are unchanged and omit that field. `~/.boppi/history.json` is not uploaded. Watch does not protect the machine or observe agent activity.
- The package is now published as `@boppi/cli`. The old `boppi` package is no longer updated.

## 0.4.0

Discovers the AI clients people actually run, not only Claude Desktop, Claude Code, and Cursor.

- Discovers MCP and tool configs for VS Code, GitHub Copilot, Windsurf, Cline, Roo Code, Continue, Zed, Gemini CLI, Codex CLI, Amazon Q, JetBrains/Junie, Goose, and LM Studio, and project `.mcp.json` / `.cursor/mcp.json` under common code folders.
- Inventory-only detection of ChatGPT, Claude, Copilot, Perplexity, and Ollama desktop apps, and of known AI browser extensions in Chrome, Edge, Brave, and Arc profiles.
- Reports AI provider key names present in the environment and common dotfiles, and flags plaintext credentials inside MCP configs. Values are not collected.
- `boppi push` says the site is behind Vercel protection when a 401 body is Vercel's "Protected deployment" page.

## 0.2.0

The free beta release.

- `boppi push`: send one scan's sanitized inventory to a Boppi workspace with a collector token (`npx boppi push`, then paste the token at the hidden prompt; `BOPPI_TOKEN` or `--token` for scripts). This is the only command that uses the network. It sends agent, MCP server, permission, and integration records as a snapshot, so a machine that gets fixed shows up fixed. `--dry-run` prints exactly what would be sent; `--file` pushes an earlier `--json` export; `--merge` keeps records absent from the scan.
- `boppi history`: the last 20 local scan summaries and what changed between them. Scans now record a sanitized summary in `~/.boppi/history.json`; `--history-file` moves it.
- Credential arguments are redacted. Values that look like tokens, keys, bearer or JWT values, or connection strings with embedded passwords; the value after a flag whose name says credential (`--api-key x`, `--token x`, `-p x`); and the value side of `--key=...` or `NAME_PASSWORD=...` never reach a model, export, history file, or verifier bundle. Previously only env values and flag names were protected, and the value after `--token` went through untouched.
- The report gains an MCP SERVERS table, a COVERAGE section that separates what the scan established from what it cannot know, a CHANGES SINCE LAST SCAN comparison, and a NEXT STEPS footer that names the exact `boppi verify` command for the export you just wrote.
- `boppi verify` explains each grade in plain words next to its reason code and ends with the next action. Contradiction fixture names are sanitized and proven to stay inside the output directory.
- Argument errors are no longer silent: an unknown `--only` client or a missing `--config` file exits 2 with the reason instead of reporting a clean machine. A config that is a directory or unreadable says so instead of "invalid JSON". A config rejected for secret material says what to do about it.
- Path fingerprints are keyed with a per-machine secret (`~/.boppi/fingerprint-key`, created once, owner-only), so a common path such as a home directory cannot be recovered by hashing guesses. Fingerprints stay stable on one machine and differ across machines.
- A clean scan ("no exposure paths") no longer says "good sign". It says it is not proof the environment is safe.

## 0.1.0

First public release.

- One-command local scan: `boppi scan` discovers Claude Desktop, Claude Code, and Cursor MCP configurations on this machine.
- Builds an evidence-backed inventory of agents, MCP servers, capabilities, and permissions, then maps potential exposure paths between them.
- Root-cause clustering names the single highest-leverage fix and a minimal remediation plan.
- Machine-readable JSON export (export v2 schema plus exposure paths) and a self-contained HTML report.
- CI-friendly: `--fail-on <severity>` exits non-zero when findings or paths reach the threshold.
- Runs 100% locally; reads only MCP configuration metadata and lists every file it read in a privacy footer.
