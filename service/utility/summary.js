import { styleText } from 'node:util';

const RULE_HEAVY = '='.repeat(60);
const RULE_LIGHT = '-'.repeat(60);

// Pulls a readable reason out of a failed Response. Actions report failures in
// different shapes: some set a message, some only pass the caught error, and a
// few add generic errors, so every source is collected and de-duplicated.
export function describeFailure(response) {
	if (!response)
		return { reason: 'No response was returned.', source: null, code: null };

	const parts = [];
	const push = (value) => {
		if (value === null || value === undefined)
			return;
		const text = String(value).trim();
		if ((text.length > 0) && !parts.includes(text))
			parts.push(text);
	};

	push(response.message);
	if (response.err)
		push(response.err.message ?? response.err);
	if (Array.isArray(response.errors)) {
		for (const error of response.errors) {
			if (!error)
				continue;
			push(error.message ?? error);
		}
	}

	return {
		reason: parts.length > 0 ? parts.join('; ') : 'Unknown failure.',
		source: response.clazz ? `${response.clazz}${response.method ? '.' + response.method : ''}` : null,
		code: response.code ?? null
	};
}

export function formatDuration(ms) {
	if ((ms === null) || (ms === undefined) || Number.isNaN(ms))
		return '-';
	if (ms < 1000)
		return `${Math.round(ms)}ms`;

	const seconds = ms / 1000;
	if (seconds < 60)
		return `${seconds.toFixed(1)}s`;

	const totalSeconds = Math.round(seconds);
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const secs = totalSeconds % 60;
	if (hours > 0)
		return `${hours}h ${minutes}m ${secs}s`;
	return `${minutes}m ${secs}s`;
}

// Leaf repo names of the (already filtered) build tree, in build order.
export function plannedRepos(repos) {
	const results = [];
	if (!Array.isArray(repos))
		return results;

	for (const repo of repos) {
		if (repo.repos) {
			results.push(...plannedRepos(repo.repos));
			continue;
		}
		if (repo.repo)
			results.push(repo.repo);
	}
	return results;
}

// Turns a build log into the numbers and failure details shown at the end of a
// run. The log is only read, so this also works on a log loaded from disk.
export function buildSummary(buildLog) {
	const repoResults = Array.isArray(buildLog.repoResults) ? buildLog.repoResults : [];
	const planned = plannedRepos(buildLog.repos);
	const processed = new Set(repoResults.map(l => l.name.toLowerCase()));

	const succeeded = repoResults.filter(l => l.success === true);
	const failed = repoResults.filter(l => l.success === false);
	// a repo that started but has no outcome was cut off, by a throw or a sibling
	const unfinished = repoResults.filter(l => (l.success !== true) && (l.success !== false));
	const notRun = planned.filter(l => !processed.has(l.toLowerCase()));
	const changed = repoResults.filter(l => Array.isArray(l.steps) && l.steps.some(s => s.dirty === true));

	const steps = [];
	for (const repo of repoResults) {
		for (const step of (repo.steps || [])) {
			let entry = steps.find(l => l.action.toLowerCase() === step.action.toLowerCase());
			if (!entry) {
				entry = { action: step.action, succeeded: 0, failed: 0, durationMs: 0 };
				steps.push(entry);
			}

			if (step.completed === true)
				entry.succeeded++;
			else
				entry.failed++;
			entry.durationMs += step.durationMs ?? 0;
		}
	}

	const slowest = repoResults
		.filter(l => typeof l.durationMs === 'number')
		.sort((a, b) => b.durationMs - a.durationMs)
		.slice(0, 5)
		.map(l => ({ repo: l.name, durationMs: l.durationMs }));

	const failures = [];
	for (const repo of [...failed, ...unfinished]) {
		const step = Array.isArray(repo.steps) ? repo.steps.findLast(l => l.completed !== true) : null;
		failures.push({
			repo: repo.name,
			step: step ? step.action : null,
			reason: repo.reason ?? (step ? step.reason : null) ?? (repo.success === false ? 'Unknown failure.' : 'Did not finish.'),
			source: repo.source ?? null,
			code: repo.code ?? step?.code ?? null
		});
	}

	const result = buildLog.result || {};
	const success = (result.success === true) && (failures.length === 0);

	return {
		success: success,
		dryRun: buildLog.args ? buildLog.args.dryRun === true : false,
		build: buildLog.name,
		buildType: buildLog.buildType ? (buildLog.buildType.tag ?? buildLog.buildType) : null,
		filter: buildLog.args && Array.isArray(buildLog.args.filter) ? buildLog.args.filter : null,
		startedAt: buildLog.startedAt ?? null,
		completedAt: buildLog.completedAt ?? null,
		durationMs: buildLog.durationMs ?? null,
		repos: {
			total: planned.length,
			processed: repoResults.length,
			succeeded: succeeded.length,
			failed: failed.length + unfinished.length,
			notRun: notRun.length,
			changed: changed.length
		},
		changed: changed.map(l => l.name),
		notRun: notRun,
		steps: steps,
		slowest: slowest,
		failures: failures,
		// a failure that is not tied to any repo, such as bad config or a filter
		// that matched nothing
		buildFailure: (!success && (result.success === false) && (failures.length === 0)) ? (result.failure ?? { reason: 'Unknown failure.' }) : null
	};
}

function pad(value, width) {
	return String(value).padEnd(width);
}

function padStart(value, width) {
	return String(value).padStart(width);
}

function formatTime(iso) {
	if (!iso)
		return '-';
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

// Returns { text, plain }: the console copy may carry color, the plain copy is
// for anything written to a file.
export function formatSummary(summary, options) {
	options = options || {};
	const lines = [];
	const add = (line, colored) => lines.push({ plain: line, colored: colored ?? line });

	const resultText = summary.success ? 'SUCCEEDED' : 'FAILED';
	const resultColored = styleText(summary.success ? ['bold', 'green'] : ['bold', 'red'], resultText);

	add('');
	add(RULE_HEAVY);
	add(`Build Summary: '${summary.build ?? '<unknown>'}'${summary.buildType ? ` (${summary.buildType})` : ''}`);
	add(RULE_LIGHT);
	add(`Result:      ${resultText}${summary.dryRun ? ' (dry run)' : ''}`, `Result:      ${resultColored}${summary.dryRun ? ' (dry run)' : ''}`);
	add(`Started:     ${formatTime(summary.startedAt)}`);
	add(`Finished:    ${formatTime(summary.completedAt)}`);
	add(`Duration:    ${formatDuration(summary.durationMs)}`);
	if (summary.filter && (summary.filter.length > 0))
		add(`Filter:      ${summary.filter.join(', ')}`);
	if (summary.dryRun)
		add(`Dry run:     no commits, pull requests, merges, or npm publishes were performed.`);

	add('');
	add('Repos');
	add(`  Total:     ${padStart(summary.repos.total, 4)}`);
	add(`  Succeeded: ${padStart(summary.repos.succeeded, 4)}`);
	add(`  Failed:    ${padStart(summary.repos.failed, 4)}`,
		summary.repos.failed > 0 ? styleText('red', `  Failed:    ${padStart(summary.repos.failed, 4)}`) : null);
	add(`  Not run:   ${padStart(summary.repos.notRun, 4)}`,
		summary.repos.notRun > 0 ? styleText('yellow', `  Not run:   ${padStart(summary.repos.notRun, 4)}`) : null);
	add(`  Changed:   ${padStart(summary.repos.changed, 4)}${summary.changed.length > 0 ? `  (${summary.changed.join(', ')})` : ''}`);

	if (summary.steps.length > 0) {
		const width = Math.max(6, ...summary.steps.map(l => l.action.length)) + 2;
		add('');
		add(`Steps${' '.repeat(width - 3)}${padStart('ok', 4)}  ${padStart('failed', 6)}  ${padStart('time', 9)}`);
		for (const step of summary.steps) {
			const line = `  ${pad(step.action, width)}${padStart(step.succeeded, 4)}  ${padStart(step.failed, 6)}  ${padStart(formatDuration(step.durationMs), 9)}`;
			add(line, step.failed > 0 ? styleText('red', line) : null);
		}
	}

	if (summary.slowest.length > 0) {
		const width = Math.max(...summary.slowest.map(l => l.repo.length)) + 2;
		add('');
		add('Slowest repos');
		for (const repo of summary.slowest)
			add(`  ${pad(repo.repo, width)}${padStart(formatDuration(repo.durationMs), 9)}`);
	}

	if (summary.buildFailure) {
		add('');
		add('Build failure', styleText('red', 'Build failure'));
		add(`  reason:  ${summary.buildFailure.reason}`);
		if (summary.buildFailure.source)
			add(`  source:  ${summary.buildFailure.source}`);
		if (summary.buildFailure.code)
			add(`  code:    ${summary.buildFailure.code}`);
	}

	if (summary.failures.length > 0) {
		add('');
		add(`Failures (${summary.failures.length})`, styleText('red', `Failures (${summary.failures.length})`));
		for (const failure of summary.failures) {
			add(`  ${failure.repo}`, styleText('bold', `  ${failure.repo}`));
			add(`    step:    ${failure.step ?? '-'}`);
			add(`    reason:  ${failure.reason}`);
			if (failure.source)
				add(`    source:  ${failure.source}`);
			if (failure.code)
				add(`    code:    ${failure.code}`);
		}
	}

	if (summary.notRun.length > 0) {
		add('');
		add(`Not run (${summary.notRun.length}), skipped after the failure`);
		for (const repo of summary.notRun)
			add(`  ${repo}`);
	}

	if (options.logFile) {
		add('');
		add(`Full log:    ${options.logFile}`);
	}
	add(RULE_HEAVY);

	return {
		text: lines.map(l => l.colored).join('\n'),
		plain: lines.map(l => l.plain).join('\n')
	};
}
