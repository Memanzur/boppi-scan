/** ANSI terminal report renderer for the Boppi CLI. */
'use strict';
const { rankPredictions } = require('../predict');
const { buildSecurityReport, CLOSING_LINE } = require('../securityReport');

const PATH_RULE_FOR_TEMPLATE = Object.freeze({ 'EP-A': 'AE-001', 'EP-B': 'AE-002', 'EP-C': 'AE-004', 'EP-D': 'AE-003', 'EP-E': 'AE-007', 'EP-F': 'AE-005' });
const SEVERITY_ORDER = Object.freeze({ critical: 4, high: 3, medium: 2, low: 1 });

function makeStyle(useColor) {
  const wrap = (open, close) => value => (useColor ? `[${open}m${value}[${close}m` : String(value));
  return {
    bold: wrap(1, 22), dim: wrap(2, 22), red: wrap(31, 39), yellow: wrap(33, 39),
    green: wrap(32, 39), cyan: wrap(36, 39), magenta: wrap(35, 39), orange: wrap(33, 39),
  };
}

function severityBadge(severity, useColor) {
  if (useColor) {
    if (severity === 'critical') return '🔴 CRITICAL';
    if (severity === 'high') return '🟠 HIGH';
    if (severity === 'medium') return '🟡 MEDIUM';
    return '⚪ LOW';
  }
  return { critical: 'CRIT', high: 'HIGH', medium: 'MED', low: 'LOW' }[severity] || severity.toUpperCase();
}

function pad(value, width) {
  const text = String(value ?? '');
  return text.length >= width ? text : text + ' '.repeat(width - text.length);
}

function chainFor(exposurePath) {
  return exposurePath.nodes.map(n => n.label).join(' -> ');
}

function coveredKeys(paths) {
  const covered = new Set();
  for (const p of paths) {
    const rule = PATH_RULE_FOR_TEMPLATE[p.templateId];
    if (rule) covered.add(`${p.agentId}:${rule}`);
  }
  return covered;
}

function plural(count, noun) { return `${count} ${noun}${count === 1 ? '' : 's'}`; }

function autoFixOffer(report) {
  const count = report.autoFixCount || 0;
  if (!count) return '';
  return `${count} ${count === 1 ? 'risk' : 'risks'} can be fixed automatically. Run npx @boppi/cli fix`;
}

function editSentence(step) {
  if (step.edit.action === 'move_server') return `Move the "${step.edit.server}" entry from ${step.client.label}'s MCP configuration to ${step.target ? step.target.label : step.edit.toClient}. Rescan afterward to verify the change landed.`;
  return `Remove the "${step.edit.server}" entry from ${step.client.label}'s MCP configuration. Rescan afterward to verify the change landed.`;
}

/** The scanned config files the edit applies to, so the instruction names a real file. */
function editLocations(step, report) {
  const client = (report.discovery || []).find(c => c.clientKey === step.client.key);
  const verb = step.edit.action === 'move_server' ? 'move' : 'remove';
  return client ? client.files.filter(f => f.status === 'found').map(f => `${verb} the "${step.edit.server}" entry from ${f.path}`) : [];
}

/** What the agent gives up, from the prediction's inventory-derived disruption. */
function disruptionSentence(prediction) {
  const d = prediction.disruption;
  if (!d) return null;
  if (!d.lost.length) return 'the agent loses no capability it does not also get from another server';
  return `the agent loses ${d.lost.join(', ')}${d.kept.length ? ` and keeps ${d.kept.join(', ')} through other servers` : ''}`;
}

function summaryLine(report) {
  const { inventory, paths } = report;
  const criticalPaths = paths.filter(p => p.severity === 'critical').length;
  const criticalFindings = inventory.findings.filter(f => f.severity === 'critical' && f.status === 'open').length;
  return `${plural(inventory.agents.length, 'agent')} · ${plural(inventory.mcpServers.length, 'MCP server')} · ${plural(paths.length, 'exposure path')} (${criticalPaths} critical) · ${plural(inventory.findings.length, 'finding')} (${criticalFindings} critical)`;
}

function fileStatus(file) {
  if (file.format === 'presence') {
    if (file.status === 'found') return file.serverCount ? `${file.serverCount} installed` : 'installed';
    if (file.status === 'unreadable') return `could not be scanned (${file.reason || 'unreadable'})`;
    return 'not installed';
  }
  if (file.format === 'text') {
    if (file.status === 'found') return file.serverCount ? `${file.serverCount} name${file.serverCount === 1 ? '' : 's'}` : 'no matching names';
    if (file.status === 'unreadable') return `could not be scanned (${file.reason || 'unreadable'})`;
    if (file.status === 'skipped') return `skipped (${file.reason || 'skipped'})`;
    return 'not found';
  }
  if (file.status === 'found') return `${file.serverCount} server${file.serverCount === 1 ? '' : 's'}`;
  if (file.status === 'unreadable') return `could not be scanned (${file.reason || 'invalid JSON'})`;
  if (file.status === 'skipped') return `skipped (${file.reason || 'skipped'})`;
  return 'not found';
}

function renderBriefReport(report, options = {}) {
  const useColor = options.color !== false;
  const s = makeStyle(useColor);
  const security = report.securityReport || buildSecurityReport(report, report.home);
  const paint = security.score >= 75 ? s.green : security.score >= 50 ? s.yellow : s.red;
  const lines = [];
  const out = (...values) => lines.push(values.join(''));
  const counts = security.counts;
  const first = report.firstRun || {};
  out(s.bold('BOPPI'), s.dim(' · Security score · '), paint(s.bold(`${security.score}/100 ${security.grade}`)));
  out(s.dim('Higher is safer'));
  out(first.verdict || (security.clean ? 'No risky AI access found.' : ''));
  out('');
  out(`${counts.aiTools} AI tool${counts.aiTools === 1 ? '' : 's'} · ${counts.toolServers} tool server${counts.toolServers === 1 ? '' : 's'} · ${counts.exposedKeys} exposed key${counts.exposedKeys === 1 ? '' : 's'}`);
  if (first.found && first.found.length) {
    out('');
    out(s.bold('FOUND'));
    for (const item of first.found) out(`  ${item.name}  ${s.dim(item.detail)}`);
  }
  const keyLines = (report.credentialNames || []).slice(0, 8);
  if (keyLines.length) {
    out('');
    out(s.bold('KEYS'), s.dim('  names only, values not collected'));
    for (const entry of keyLines) out(`  ${entry.name}  ${s.dim(entry.where)}`);
  }
  if (first.hygiene && first.hygiene.length) {
    out('');
    out(s.bold('HYGIENE'));
    for (const item of first.hygiene) {
      const badge = item.severity === 'high' || item.severity === 'critical' ? s.red(item.severity.toUpperCase()) : s.yellow(item.severity.toUpperCase());
      out(`  ${badge}  ${item.sentence}`);
    }
  }
  if (security.risks.length) {
    out('');
    out(s.bold('TOP RISKS'));
    security.risks.forEach((risk, index) => {
      const badge = risk.severity === 'critical' || risk.severity === 'high' ? s.red(risk.severity.toUpperCase()) : s.yellow(risk.severity.toUpperCase());
      out(`  ${index + 1}. ${badge}  ${risk.sentence}`);
      if (risk.fix) out(s.dim(`     ${risk.fix}`));
    });
  } else if (first.good && first.good.length) {
    out('');
    out(s.bold('GOOD'));
    for (const line of first.good) out(`  ${line}`);
  }
  if (first.checked) {
    out('');
    out(s.dim(`Checked ${first.checked.tools} AI tools across ${first.checked.configLocations} config locations. ${first.checked.present} present.`));
  }
  if (first.disclaimer) out(s.dim(first.disclaimer));
  if (first.next && first.next.length && !security.risks.length) {
    out('');
    out(s.bold('NEXT'));
    first.next.forEach((step, index) => out(`  ${index + 1}. ${step}`));
  }
  if (report.incomplete && report.incomplete.length) out(s.yellow(`Incomplete: ${report.incomplete.join(', ')}`));
  const offer = autoFixOffer(report);
  if (offer) {
    out('');
    out(offer);
  }
  if (!options.json && !options.html && !options.sarif) {
    out('');
    out(s.dim(CLOSING_LINE));
  }
  return lines.join('\n');
}

function renderReport(report, options = {}) {
  if ((options.command || 'scan') === 'scan' && !options.verbose && !options.quiet) return renderBriefReport(report, options);
  const useColor = options.color !== false;
  const s = makeStyle(useColor);
  const command = options.command || 'scan';
  const lines = [];
  const out = (...values) => lines.push(values.join(''));

  if (options.quiet) {
    out(summaryLine(report));
    out(s.dim(`files read: ${report.filesRead.length} (run without --quiet for the full report and file list)`));
    return lines.join('\n');
  }

  out(s.bold('BOPPI'), s.dim(' · AI Agent Security scan · v'), s.dim(report.version));
  out(s.dim(`${report.startedAt} · completed in ${(report.durationMs / 1000).toFixed(2)}s · everything ran locally`));
  out('');

  out(s.bold('DISCOVERY'));
  for (const client of report.discovery) {
    for (const file of client.files) {
      const mark = file.status === 'found' ? s.green('  ✓ ') : file.status === 'unreadable' ? s.red('  ! ') : s.dim('  · ');
      out(mark, pad(client.label, 20), pad(file.path, 64), '  ', s.dim(fileStatus(file)));
    }
    if (client.scanError) out(s.red('  ! '), pad(client.label, 20), s.red(`analysis failed (${client.scanError}) · this client is missing from every section below`));
  }
  out('');
  const toolCount = report.inventory.mcpServers.reduce((sum, m) => sum + (m.exposedTools || []).length, 0);
  out(s.bold('INVENTORY  '), summaryLine(report), s.dim(toolCount ? ` · ${toolCount} declared tools` : ''));

  if (command === 'agents' || command === 'scan') {
    out('');
    out(s.bold(`AGENTS (${report.inventory.agents.length})`));
    const byAgent = new Map(report.prioritization.perAgent.map(a => [a.agentId, a]));
    out(s.dim('  ' + pad('agent', 18) + pad('risk', 18) + pad('servers', 9) + pad('capabilities', 14) + 'worst exposure path'));
    for (const agent of [...report.inventory.agents].sort((a, b) => (b.riskScore || 0) - (a.riskScore || 0))) {
      const servers = report.inventory.mcpServers.filter(m => m.agentId === agent.id);
      const caps = new Set(servers.flatMap(m => m.capabilities || []));
      const top = byAgent.get(agent.id);
      out('  ', pad(agent.name, 18), pad(`${agent.riskScore ?? 0}/100 ${agent.riskLevel || 'low'}`, 18), pad(servers.length, 9), pad(caps.size, 14), top ? `${severityBadge(top.highestPath.severity, useColor)} ${top.highestPath.label}` : s.dim('none'));
      if (options.verbose) {
        for (const server of servers) {
          out(s.dim(`      ${server.name}${server.command ? ` (${server.command}${server.arguments?.length ? ' ' + server.arguments[0] : ''})` : ''} · trust: ${server.trustStatus} · capabilities: ${(server.capabilities || []).join(', ') || 'none evidenced'}`));
        }
      }
    }
  }

  if (command === 'scan') {
    out('');
    out(s.bold(`MCP SERVERS (${report.inventory.mcpServers.length})`));
    if (!report.inventory.mcpServers.length) out(s.dim('  No supported MCP servers were found in the examined configuration files.'));
    for (const server of report.inventory.mcpServers) {
      const agent = report.inventory.agents.find(candidate => candidate.id === server.agentId);
      const capabilities = (server.capabilities || []).join(', ') || 'no supported capability identified';
      out('  ', s.bold(server.name), s.dim(` · ${agent ? agent.name : 'unknown agent'} · capabilities: ${capabilities}`));
      const tiers = (server.tools || []).map(tool => {
        const label = tool.action_tier === 'unknown' ? 'needs review' : (tool.action_tier_label || tool.action_tier);
        return `${tool.name} (${label}${tool.high_reach ? ', high reach' : ''})`;
      }).join(', ');
      if (tiers) out(s.dim(`      tools: ${tiers}`));
    }
    out('');
    out(s.bold('CREDENTIAL NAMES'), s.dim('  values are never collected'));
    const credentialNames = report.credentialNames || [];
    const inlineCredentials = report.inlineCredentials || [];
    if (!credentialNames.length && !inlineCredentials.length) out(s.dim('  No provider key names in the environment or the checked dotfiles, and no plaintext credential flagged in an MCP config.'));
    for (const entry of credentialNames) out('  ', entry.name, s.dim(`  present in ${entry.where}`));
    for (const entry of inlineCredentials) out('  ', 'plaintext in config', s.dim(`  ${entry.label} · ${entry.server} · ${entry.names}`));
    out('');
    out(s.bold('COVERAGE'));
    out('  ', s.green('Established: '), `${report.inventory.agents.length} agent${report.inventory.agents.length === 1 ? '' : 's'}, ${report.inventory.mcpServers.length} MCP server${report.inventory.mcpServers.length === 1 ? '' : 's'}, and ${report.filesRead.length} configuration file${report.filesRead.length === 1 ? '' : 's'} examined.`);
    out('  ', s.dim('Not established: '), 'runtime behavior, activity that did not appear in configuration, or access not evidenced by the scanned metadata.');
    if (report.incomplete?.length) out('  ', s.yellow('Incomplete: '), `these sources could not be fully analyzed: ${report.incomplete.join(', ')}.`);
    else out('  ', s.dim('Scan status: '), 'complete for the supported configuration sources that were found.');
  }

  if (command === 'paths' || command === 'scan') {
    out('');
    const shown = options.verbose ? report.paths : report.paths.slice(0, 5);
    out(s.bold(`EXPOSURE PATHS (${report.paths.length})`), s.dim(report.paths.length > shown.length ? `  showing ${shown.length}; --verbose for all` : ''));
    if (!report.paths.length) out(s.dim('  No potential exposure paths from the evidenced inventory. This is not proof that the environment is safe; re-scan after config changes.'));
    for (const p of shown) {
      out('  ', severityBadge(p.severity, useColor), '  ', s.bold(p.label), s.dim(`  [${p.templateId} · confidence ${p.confidence}${p.stale ? ' · stale evidence' : ''}]`));
      out('     ', s.cyan(chainFor(p)));
      out('     ', s.dim('why: '), p.whyItMatters);
      out('     ', s.dim('fix: '), p.remediation);
      if (options.verbose) out('     ', s.dim(`evidence: ${p.evidenceCount} source(s) · ${p.disclaimer}`));
      out('');
    }
  }

  if (command === 'scan' && report.historyChanges) {
    if (!report.paths.length) out('');
    out(s.bold('CHANGES SINCE LAST SCAN'), s.dim(`  compared with ${report.historyChanges.comparedAt}`));
    out('  ', `${report.historyChanges.newPaths} new exposure path${report.historyChanges.newPaths === 1 ? '' : 's'} · ${report.historyChanges.resolvedPaths} resolved/no longer present · ${report.historyChanges.agentDelta >= 0 ? '+' : ''}${report.historyChanges.agentDelta} agents · ${report.historyChanges.serverDelta >= 0 ? '+' : ''}${report.historyChanges.serverDelta} MCP servers`);
  } else if (command === 'scan') {
    if (!report.paths.length) out('');
    out(s.bold('CHANGES SINCE LAST SCAN'));
    out('  ', s.dim('First local scan. Run Boppi again after changing your environment to see what changed.'));
  }

  const ranked = (command === 'paths' || command === 'scan') ? rankPredictions(report.predictions || [], report.paths) : [];
  if (ranked.length) {
    out('');
    const { prediction: top, eliminatedSeverity } = ranked[0];
    const total = report.paths.length;
    out(s.bold('ROOT CAUSE  '), s.dim('the single config edit that breaks the most exposures, checked by rescanning without it'));
    out('  ', s.green('▸ '), s.bold(`Fix: ${editSentence(top)}`));
    for (const line of editLocations(top, report)) out('    ', s.dim('edit: '), line);
    const brk = [`${top.predictedEliminated.length} of ${total} exposure${total === 1 ? '' : 's'}`];
    if (eliminatedSeverity.critical) brk.push(`${eliminatedSeverity.critical} critical`);
    if (eliminatedSeverity.high) brk.push(`${eliminatedSeverity.high} high`);
    out('    ', s.dim('breaks '), s.bold(brk.join(' · ')), s.dim(`  (leaves ${total - top.predictedEliminated.length})`));
    const cost = disruptionSentence(top);
    if (cost) out('    ', s.dim('cost: '), cost);
    out('    ', s.dim('compare every candidate fix with '), s.bold('boppi plan'), s.dim(', apply one with '), s.bold(`boppi fix --server ${JSON.stringify(top.edit.server)}`));
    const plan = report.remediationPlan;
    if (plan && plan.steps.length > 1) {
      out('  ', s.dim(`Full plan to break all ${plan.targetedExposures} high-or-critical exposures, ${plan.steps.length} changes${plan.breaksAll ? '' : ` (${plan.residualExposureKeys.length} would remain)`}:`));
      plan.steps.forEach((step, i) => {
        out(s.dim(`     ${i + 1}. `), editSentence(step), s.dim(` (breaks ${step.breaksCount})`));
        for (const line of editLocations(step, report)) out(s.dim('        edit: '), line);
      });
    }
  }

  if (command === 'scan') {
    const covered = coveredKeys(report.paths);
    const open = report.inventory.findings.filter(f => !['resolved', 'accepted_risk', 'false_positive'].includes(f.status));
    const standalone = open.filter(f => !covered.has(`${f.agentId}:${f.ruleId}`));
    const list = options.verbose ? open : standalone;
    out('');
    out(s.bold(`FINDINGS (${open.length})`), s.dim(options.verbose ? '' : standalone.length < open.length ? `  ${open.length - standalone.length} shown above as exposure paths; --verbose for all` : ''));
    if (!list.length) out(s.dim(open.length ? '  All open findings are represented in the exposure paths above.' : '  No rule-engine findings from the evidenced inventory.'));
    const agentName = id => report.inventory.agents.find(a => a.id === id)?.name || id;
    for (const f of [...list].sort((a, b) => (SEVERITY_ORDER[b.severity] || 0) - (SEVERITY_ORDER[a.severity] || 0))) {
      out('  ', severityBadge(f.severity, useColor), '  ', pad(f.ruleId, 8), pad(agentName(f.agentId), 16), f.title);
      if (options.verbose) out(s.dim(`       ${f.recommendation}`));
    }
    out('');
    out(s.dim('  Findings and capabilities from config scans are inferred from evidenced identity (package names,'));
    out(s.dim('  directory arguments, environment variable names). Every claim carries its evidence in --json.'));
  }

  out('');
  out(s.bold('NEXT STEPS'));
  if (report.paths.length && options.json) {
    out('  ', `1. Apply the fix above, then run ${s.bold(`boppi verify ${options.json}`)} to confirm the paths are gone.`);
  } else if (report.paths.length) {
    out('  ', `1. Rerun with ${s.bold('--json boppi-scan.json')} to save these predictions, apply the fix, then ${s.bold('boppi verify boppi-scan.json')} confirms it.`);
  } else {
    out('  ', `1. Rescan after you add or change an MCP server; ${s.bold('boppi history')} shows what changed between runs.`);
  }
  out('  ', `2. ${s.bold('boppi scan --html boppi-report.html')} writes a shareable report with the evidence for every claim.`);
  out('  ', `3. Working with a team? ${s.bold('boppi push')} sends this sanitized inventory to your Boppi workspace (it asks for your collector token). Nothing else ever leaves the machine.`);
  if ((options.command || 'scan') === 'scan') {
    const offer = autoFixOffer(report);
    if (offer) out('  ', `4. ${offer}`);
  }
  out('');
  out(s.bold('PRIVACY'), s.dim('  Files read this run (metadata only, sanitized in memory, nothing left this machine):'));
  for (const file of report.filesRead) out(s.dim(`  - ${file}`));
  if (!report.filesRead.length) out(s.dim('  - none (no configuration files were found)'));
  out(s.dim('  Secret values, file contents, and raw path names are never collected. Paths become fingerprints.'));

  return lines.join('\n');
}

/** The closing line of a plain `boppi scan`, so solo users find the team dashboard. Nothing for exports, --quiet, or other commands. */
function pushHint(options = {}) {
  // The short report already ends with this line. Verbose keeps the long report and adds it here.
  if (!options.verbose || options.command !== 'scan' || options.quiet || options.json || options.html || options.sarif) return '';
  return makeStyle(options.color !== false).dim(CLOSING_LINE);
}

module.exports = { renderReport, renderBriefReport, summaryLine, pushHint, PATH_RULE_FOR_TEMPLATE, CLOSING_LINE };
