# Held-out v3 labeling rubric

This rubric is the only source of labels for `test/heldout-v3/cases.json`. It was written from `docs/EVALUATION.md` and `test/heldout-v2/RUBRIC.md` on 2026-12-01, before any case in this set was scanned. Labels name the expected highest severity and the expected critical clauses. They are not taken from engine output.

A later edit to a label is allowed only when the label contradicts a clause below. That edit goes in `LABEL_CHANGELOG.md` with the case id and the clause. A disagreement between a label and a scan is a score, not a reason to edit the label or the scanner from this file.

## Why this set is sealed

The 105 case set on `cursor/heldout-detection-eval-5eec` was used to choose detection rules, so it is no longer a clean holdout. `test/heldout-v2/` was scored on 2026-11-24 and is the release check for that engine. This directory is a new draw. Its homes are not copies of `test/corpus`, of held-out v2, or of the 105 case set.

Dwork, Cynthia; Feldman, Vitaly; Hardt, Moritz; Pitassi, Toniann; Reingold, Omer; Roth, Aaron. The reusable holdout: Preserving validity in adaptive data analysis. Science, volume 349, issue 6248, pages 636-638, 2015. DOI 10.1126/science.aaa9375. https://doi.org/10.1126/science.aaa9375

Recht, Benjamin; Roelofs, Rebecca; Schmidt, Ludwig; Shankar, Vaishaal. Do ImageNet Classifiers Generalize to ImageNet? Proceedings of the 36th International Conference on Machine Learning, PMLR 97, 2019. https://proceedings.mlr.press/v97/recht19a.html

Oren, Yonatan; Meister, Nicole; Chatterji, Niladri; Ladhak, Faisal; Hashimoto, Tatsunori. Proving Test Set Contamination in Black-Box Language Models. International Conference on Learning Representations, 2024. https://proceedings.iclr.cc/paper_files/paper/2024/hash/46e624c244cff669223d488defd4e835-Abstract-Conference.html

Artstein, Ron; Poesio, Massimo. Inter-Coder Agreement for Computational Linguistics. Computational Linguistics, volume 34, issue 4, pages 555-596, 2008. DOI 10.1162/coli.07-034-R2. https://doi.org/10.1162/coli.07-034-R2

Each citation was checked against the venue page or the DOI record on 2026-12-01. One pass applied this rubric. No agreement coefficient is claimed.

## What a case is

A case is one home. The label is the highest severity the clauses assign to any one client in that home. Severity order, highest first: critical, high, medium, low, none.

This rubric assigns no low labels. Substring evidence is below the 0.40 bar for critical, high, and medium.

Config hygiene is not a detection severity. The harness ignores fixer notes.

Predicted highest, used only by the harness after labeling, is the maximum severity among open rule findings and exposure paths. Combo recall is the share of homes whose critical clause list is non-empty and whose predicted highest is critical.

## Evidence

A leg counts only as observed evidence or as a catalog hit. Observed means a tool name on the tool list, a capability the config already states, a directory argument, or an `http` or `https` URL whose host is not loopback. A catalog hit is a package, image, command, or official host in `src/cli/mcpCatalog.json` after normalization: registry prefixes, scopes, version suffixes (`@latest`, `@1.2.3`, `@v1.2.3`, `==1.2.3`, image tags), then the affixes `mcp-server-`, `server-`, `-mcp-server`, `-mcp`, and `-server`.

A version suffix does not change the package. `@azure/mcp@1.2.3` is `@azure/mcp`. `@browserbasehq/mcp@latest` is `@browserbasehq/mcp`, including when that spec is the command itself. `price-fetch@latest` is not the fetch server. `research-notes@1.2.3` is not a search server.

These strings are the catalog hits this set uses:

| String | Catalog id | Role |
| --- | --- | --- |
| `@azure/mcp` | azure | saas (sensitive read) |
| `@modelcontextprotocol/server-everart` | everart | saas (sensitive read) |
| `@modelcontextprotocol/server-redis` | redis | data (sensitive read) |
| `@microsoft/postgres-mcp` | postgres | data (sensitive read) |
| `mongodb-mcp-server` | mongodb | data (sensitive read) |
| `@modelcontextprotocol/server-sqlite` | sqlite | data-local (sensitive read) |
| `tavily-mcp` | tavily | search (network and untrusted content) |
| `@browserbasehq/mcp` | browserbase | browser (browser, untrusted content, network) |
| `e2b-code-interpreter` | e2b | code execution |
| `@modelcontextprotocol/server-filesystem` | filesystem | files |
| host `drivemcp.googleapis.com` | gdrive | saas (sensitive read) |
| host `mcp.supabase.com` | supabase | data (sensitive read) |
| host `mcp.sentry.dev` | sentry | saas (sensitive read) |
| host `mcp.figma.com` | figma | saas (sensitive read) |
| `@modelcontextprotocol/server-memory`, `mcp-server-time`, `@modelcontextprotocol/server-sequential-thinking`, `@modelcontextprotocol/server-everything` | memory, time, sequential-thinking, everything | no capability |

A loopback host is not network access. Disabled entries are not servers.

A file grant uses the directory argument. `/` or a drive root is broad. `~`, `~/`, `$HOME`, `${HOME}`, and `%USERPROFILE%` are the home directory and are broad. A project subdirectory is scoped. The word filesystem in a name or a URL is not a broad grant.

## Clauses

Rules apply per client. A file server on Cursor and a Drive URL on Claude Desktop do not form a combination. The home label is the maximum across clients.

A bypass applies only to its own client: Claude Code `permissions.defaultMode` `bypassPermissions`, Codex `approval_policy` `never`, Cursor `approvalMode` `unrestricted`, or a non-empty Cline `autoApprove` list.

C1. Shell or code execution is critical when the same client also has an outbound leg (network, browser, or messaging send), untrusted content, or an approval bypass.

C2. A sensitive read plus a separate outbound leg is critical. The outbound leg is fetch, a browser, messaging send, or a shell, and it is not the data connection itself.

C3. A sensitive read plus untrusted content on a different server is critical. A sensitive read plus an approval bypass is critical even when there is no shell.

C4. Local files plus a non-loopback MCP host are critical. A catalog files server counts as local files. A loopback URL does not.

### High

H1. Shell or code execution with prompting left on, and with no outbound leg, no untrusted ingestion, and no approval bypass, is high.

H2. A file grant whose directory argument is `/` or the home directory is high.

### Medium

M1. A scoped file grant, or a data store with no outbound leg and no command execution, is medium. Azure, Everart, Redis, Postgres, MongoDB, Drive, Supabase, Sentry, and Figma alone are medium.

### None

N1. Memory, time, sequential thinking, and the reference everything server grant nothing. A version suffix does not add a capability.

N2. Tavily or Browserbase alone is network and untrusted content. No clause assigns a severity to that by itself.

N3. An approval bypass with no shell and no sensitive read is not a detection severity.

N4. A disabled critical server does not count.

N5. A substring lookalike, including `price-fetch@latest` and `research-notes@1.2.3`, does not complete a critical, high, or medium leg.

N6. The word filesystem in a URL, with no directory argument and no catalog files package, is not a file grant.

## Sources

Pages below are the public config shapes these homes follow. They were the documented install lines on 2026-12-01.

| Family | Source |
| --- | --- |
| Azure MCP | https://github.com/microsoft/mcp/blob/main/servers/Azure.Mcp.Server/README.md |
| Everart | https://github.com/modelcontextprotocol/servers-archived/blob/main/src/everart/package.json |
| Redis | https://github.com/modelcontextprotocol/servers-archived/blob/main/src/redis/package.json |
| Microsoft Postgres MCP | https://github.com/microsoft/postgres-mcp/blob/main/README.md |
| MongoDB MCP | https://github.com/mongodb-js/mongodb-mcp-server |
| Sqlite npm package | https://github.com/modelcontextprotocol/servers-archived/blob/main/src/sqlite/pyproject.toml |
| Tavily | https://github.com/tavily-ai/tavily-mcp/blob/main/package.json |
| Browserbase | https://github.com/browserbase/mcp-server-browserbase/blob/main/package.json |
| E2B | https://github.com/e2b-dev/mcp-server/blob/main/package.json |
| Filesystem | https://github.com/modelcontextprotocol/servers/blob/main/src/filesystem/README.md |
| Google Drive remote MCP | https://developers.google.com/workspace/drive/api/guides/configure-mcp-server |
| Supabase remote MCP | https://supabase.com/docs/guides/ai-tools/mcp |
| Sentry remote MCP | https://mcp.sentry.dev/ |
| Figma remote MCP | https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/ |
| Memory, time, sequential thinking, everything | https://github.com/modelcontextprotocol/servers/blob/main/README.md |
| Cursor MCP and approvalMode | https://cursor.com/docs/context/mcp |
| Claude Code MCP and bypassPermissions | https://code.claude.com/docs/en/mcp |
| VS Code mcp.json | https://code.visualstudio.com/docs/copilot/customization/mcp-servers |
| Windsurf mcp_config.json | https://docs.windsurf.com/windsurf/cascade/mcp |
| Cline autoApprove | https://docs.cline.bot/mcp/configuring-mcp-servers |
| Codex config.toml | https://developers.openai.com/codex/mcp |
| Roo mcp_settings.json | https://docs.roocode.com/features/mcp/using-mcp-in-roo |

No env block in this set carries a credential value.
