import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { colorizeDiff, dependencyGroups, groupHeading, partChanged, stripRange } from '../../service/utility/version.js';
import NcuDependencyCheckActionBuildService from '../../service/action/ncu/dependencyCheck.js';
import NcuDependencyUpdateActionBuildService from '../../service/action/ncu/dependencyUpdate.js';
import DependencyCheckAccumulatePluginBuildService from '../../service/plugin/dependencyCheckAccumulate.js';
import DependencyUpdateAccumulatePluginBuildService from '../../service/plugin/dependencyUpdateAccumulate.js';

import { logger } from '../helpers.js';

const RED = '\u001b[31m';
const CYAN = '\u001b[36m';
const GREEN = '\u001b[32m';
const MAGENTA = '\u001b[35m';
const BOLD = '\u001b[1m';
const UNBOLD = '\u001b[22m';
const RESET = '\u001b[39m';

/* eslint-disable no-control-regex -- the ansi escapes are exactly what these match */
const ANSI = /\u001b\[[0-9]+m/;
const ANSI_ALL = /\u001b\[[0-9]+m/g;
/* eslint-enable no-control-regex */

const stripAnsi = (value) => value.replace(ANSI_ALL, '');

// styleText follows the color support of process.stdout, which is not a tty
// under the test runner, so color has to be forced to assert on the escapes.
function withColor(fn) {
	const force = process.env.FORCE_COLOR;
	const none = process.env.NO_COLOR;
	process.env.FORCE_COLOR = '1';
	delete process.env.NO_COLOR;
	try {
		return fn();
	}
	finally {
		if (force === undefined)
			delete process.env.FORCE_COLOR;
		else
			process.env.FORCE_COLOR = force;
		if (none === undefined)
			delete process.env.NO_COLOR;
		else
			process.env.NO_COLOR = none;
	}
}

// withColor for an async fn, holding the forced color until it settles.
async function withColorAsync(fn) {
	const force = process.env.FORCE_COLOR;
	const none = process.env.NO_COLOR;
	process.env.FORCE_COLOR = '1';
	delete process.env.NO_COLOR;
	try {
		return await fn();
	}
	finally {
		if (force === undefined)
			delete process.env.FORCE_COLOR;
		else
			process.env.FORCE_COLOR = force;
		if (none === undefined)
			delete process.env.NO_COLOR;
		else
			process.env.NO_COLOR = none;
	}
}

function service() {
	const instance = new NcuDependencyCheckActionBuildService();
	instance._logger = logger();
	return instance;
}

// The lookup used to read only 'dependencies', so anything ncu reported from
// another section arrived without a current version and printed as 'none'.
describe('dependency check current versions', () => {
	it('resolves a current version from every dependency section', () => {
		const upgrades = service()._mapCurrentVersions(
			{ vue: '^3.5.43', eslint: '^10', vuetify: '^4.2.3', fsevents: '^2.4.0' },
			{
				dependencies: { vue: '^3.5.42' },
				devDependencies: { eslint: '^9' },
				peerDependencies: { vuetify: '^4.2.1' },
				optionalDependencies: { fsevents: '^2.3.3' }
			});

		assert.deepEqual(upgrades, {
			vue: { current: '^3.5.42', upgrade: '^3.5.43' },
			eslint: { current: '^9', upgrade: '^10' },
			vuetify: { current: '^4.2.1', upgrade: '^4.2.3' },
			fsevents: { current: '^2.3.3', upgrade: '^2.4.0' }
		});
	});

	// library_client_vue3_vuetify3 carries vuetify in both sections; the pinned
	// dev range is the useful one, so section order has to win.
	it('prefers the earlier section when a package is listed twice', () => {
		const upgrades = service()._mapCurrentVersions({ vuetify: '^4.2.3' },
			{ devDependencies: { vuetify: '^4.2.1' }, peerDependencies: { vuetify: '^4' } });

		assert.deepEqual(upgrades, { vuetify: { current: '^4.2.1', upgrade: '^4.2.3' } });
	});

	it('omits the current version for a package that is in no section', () => {
		const upgrades = service()._mapCurrentVersions({ bogus: '^1.0.0' },
			{ dependencies: { vue: '^3.5.42' } });

		assert.deepEqual(upgrades, { bogus: { upgrade: '^1.0.0' } });
		assert.ok(!('current' in upgrades.bogus));
	});

	it('skips sections the package file does not have', () => {
		const upgrades = service()._mapCurrentVersions({ eslint: '^10' },
			{ devDependencies: { eslint: '^9' } });

		assert.deepEqual(upgrades, { eslint: { current: '^9', upgrade: '^10' } });
	});

	it('treats a blank version range as no current version', () => {
		const upgrades = service()._mapCurrentVersions({ eslint: '^10' },
			{ devDependencies: { eslint: '' } });

		assert.deepEqual(upgrades, { eslint: { upgrade: '^10' } });
	});

	it('leaves an empty upgrade set alone', () => {
		assert.deepEqual(service()._mapCurrentVersions({}, { dependencies: { vue: '^3.5.42' } }), {});
	});
});

// Runs the accumulate plugin over the steps the way complete does, minus the
// file write, and hands back what the console and the file each received.
// The exit code the plugin set is handed back too, and the process exit code
// put back, so the test run itself does not exit with it.
async function accumulate(steps, Plugin = DependencyCheckAccumulatePluginBuildService, args = {}) {
	const plugin = new Plugin();
	plugin._logger = logger();
	plugin._outputAccumulator = '';
	plugin._outputAccumulatorPlain = '';
	plugin._steps = steps;

	const buildLog = { args: args };
	const exitCode = process.exitCode;
	process.exitCode = undefined;
	let exitCodeSet;
	try {
		await plugin._completeBefore('correlation', buildLog);
		for (const step of steps)
			await plugin._completeItem('correlation', buildLog, step);
		await plugin._completeAfter('correlation', buildLog);
	}
	finally {
		exitCodeSet = process.exitCode;
		process.exitCode = exitCode;
	}

	return { plugin: plugin, console: plugin._outputAccumulator, file: plugin._outputAccumulatorPlain, exitCode: exitCodeSet };
}

describe('dependency check exit code', () => {
	const UPGRADES = { vue: { current: '^3.5.46', upgrade: '^3.5.47' } };
	const DETAILED = { detailedExitCode: true };

	it('leaves the exit code alone with upgrades unless asked for', async () => {
		const output = await accumulate([ { repo: 'repo_a', repo_url: 'a.git', upgrades: UPGRADES } ]);
		assert.equal(output.exitCode, undefined);
	});

	it('exits with 2 when asked for and every upgrade is a patch or minor', async () => {
		const output = await accumulate([
			{ repo: 'repo_a', repo_url: 'a.git', upgrades: UPGRADES },
			{ repo: 'repo_b', repo_url: 'b.git', upgrades: { vite: { current: '^7.1.0', upgrade: '^7.2.0' } } },
			{ repo: 'repo_c', repo_url: 'c.git', upgrades: {} } ], DependencyCheckAccumulatePluginBuildService, DETAILED);
		assert.equal(output.exitCode, 2);
	});

	// any 0.x change may break, even a patch, so it is held like a 0.x minor
	it('exits with 3 when asked for and the only breaking upgrades are 0.x', async () => {
		const output = await accumulate([
			{ repo: 'repo_a', repo_url: 'a.git', upgrades: UPGRADES },
			{ repo: 'repo_b', repo_url: 'b.git', upgrades: { '@thzero/library_common': { current: '^0.19.1', upgrade: '^0.19.2' } } } ],
			DependencyCheckAccumulatePluginBuildService, DETAILED);
		assert.equal(output.exitCode, 3);
	});

	it('exits with 4 when asked for and any upgrade is a major', async () => {
		const output = await accumulate([
			{ repo: 'repo_a', repo_url: 'a.git', upgrades: UPGRADES },
			{ repo: 'repo_b', repo_url: 'b.git', upgrades: {
				'@thzero/library_common': { current: '^0.19.1', upgrade: '^0.20.0' },
				eslint: { current: '^9.39.5', upgrade: '^10.12.0' } } } ],
			DependencyCheckAccumulatePluginBuildService, DETAILED);
		assert.equal(output.exitCode, 4);
	});

	it('leaves the exit code alone when asked for and everything is up to date', async () => {
		const output = await accumulate([
			{ repo: 'repo_a', repo_url: 'a.git', upgrades: {} },
			{ repo: 'repo_b', repo_url: 'b.git' } ], DependencyCheckAccumulatePluginBuildService, DETAILED);
		assert.equal(output.exitCode, undefined);
	});

	it('leaves the exit code alone for applied updates even when asked for', async () => {
		const output = await accumulate([ { repo: 'repo_a', repo_url: 'a.git', upgrades: UPGRADES } ],
			DependencyUpdateAccumulatePluginBuildService, DETAILED);
		assert.equal(output.exitCode, undefined);
	});
});

describe('dependency check accumulate output', () => {
	async function render(upgrades) {
		return accumulate([ { repo: 'library_client_vue3_vuetify3', repo_url: 'https://example.test/repo.git', upgrades: upgrades } ]);
	}

	it('reports the current version for a dev dependency instead of none', async () => {
		const upgrades = service()._mapCurrentVersions({ vue: '^3.5.43', eslint: '^10' },
			{ dependencies: { vue: '^3.5.42' }, devDependencies: { eslint: '^9' } });

		const output = await render(upgrades);
		assert.ok(stripAnsi(output.console).includes('vue: ^3.5.42 -> ^3.5.43'));
		assert.ok(stripAnsi(output.console).includes('eslint: ^9 -> ^10'));
		assert.ok(!output.console.includes('none'));
		assert.ok(output.file.includes('vue `^3.5.42` -> `^3.5.43`'));
		assert.ok(output.file.includes('eslint `^9` -> `^10`'));
	});

	it('still reports none for a package that is not in the package file', async () => {
		const output = await render(service()._mapCurrentVersions({ bogus: '^1.0.0' }, {}));
		assert.ok(stripAnsi(output.console).includes('bogus: none -> ^1.0.0'));
		assert.ok(output.file.includes('bogus `none` -> `^1.0.0`'));
	});

	// the file copy is markdown, which must not pick up the escape codes that
	// the console copy carries
	it('keeps the file copy free of color escapes', async () => {
		const upgrades = service()._mapCurrentVersions({ vue: '^3.5.43', eslint: '^10' },
			{ dependencies: { vue: '^3.5.42' }, devDependencies: { eslint: '^9' } });

		const output = await withColorAsync(() => render(upgrades));
		assert.ok(ANSI.test(output.console), 'the console copy should be colored');
		assert.ok(!ANSI.test(output.file), 'the file copy should have no escape codes');
	});

	it('writes the file as markdown', () => {
		assert.equal(new DependencyCheckAccumulatePluginBuildService()._outputExtension, 'md');
	});
});

// Mirrors the colorize behavior of the ncu cli: the upgrade stays plain up to
// the first part that changed and is colored from there on.
describe('dependency version colorize', () => {
	it('colors only the patch part, in green', () => {
		assert.equal(withColor(() => colorizeDiff('^18.0.12', '^18.0.14')), '^18.0.' + GREEN + '14' + RESET);
	});

	it('colors the minor and patch parts, in cyan', () => {
		assert.equal(withColor(() => colorizeDiff('^3.5.42', '^3.6.0')), '^3.' + CYAN + '6.0' + RESET);
	});

	it('colors the whole version on a major bump, in red', () => {
		assert.equal(withColor(() => colorizeDiff('^9', '^10')), '^' + RED + '10' + RESET);
		assert.equal(withColor(() => colorizeDiff('^4.2.1', '^5.0.0')), '^' + RED + '5.0.0' + RESET);
	});

	// ncu treats any change to a 0.x version as breaking
	it('colors a version zero change in red no matter which part moved', () => {
		assert.equal(withColor(() => colorizeDiff('^0.19.1', '^0.19.2')), '^0.19.' + RED + '2' + RESET);
	});

	it('leaves the range operator uncolored and compares without it', () => {
		assert.equal(withColor(() => colorizeDiff('<1.2.3', '^1.2.9')), '^1.2.' + GREEN + '9' + RESET);
		assert.equal(withColor(() => colorizeDiff('~5.0.1', '~5.0.3')), '~5.0.' + GREEN + '3' + RESET);
	});

	it('colors the whole version when there is no current version', () => {
		assert.equal(withColor(() => colorizeDiff(null, '^1.0.0')), '^' + RED + '1.0.0' + RESET);
		assert.equal(withColor(() => colorizeDiff(undefined, '^1.0.0')), '^' + RED + '1.0.0' + RESET);
	});

	it('returns the version unchanged when the stream has no color support', () => {
		const none = process.env.NO_COLOR;
		const force = process.env.FORCE_COLOR;
		process.env.NO_COLOR = '1';
		delete process.env.FORCE_COLOR;
		try {
			const result = colorizeDiff('^18.0.12', '^18.0.14');
			assert.equal(result, '^18.0.14');
			assert.ok(!ANSI.test(result));
		}
		finally {
			if (none === undefined)
				delete process.env.NO_COLOR;
			else
				process.env.NO_COLOR = none;
			if (force !== undefined)
				process.env.FORCE_COLOR = force;
		}
	});

	it('strips every range operator it knows about', () => {
		assert.equal(stripRange('^1.2.3'), '1.2.3');
		assert.equal(stripRange('~1.2.3'), '1.2.3');
		assert.equal(stripRange('>=1.2.3'), '1.2.3');
		assert.equal(stripRange('<1.2.3'), '1.2.3');
		assert.equal(stripRange('1.2.3'), '1.2.3');
	});
});

// Mirrors ncu's --format group output: which part moved decides the group, and
// the groups print in ncu's order with its headings.
describe('dependency version groups', () => {
	it('names the part of the version that moved', () => {
		assert.equal(partChanged('^18.0.12', '^18.0.14'), 'patch');
		assert.equal(partChanged('^14.4.0', '^14.5.0'), 'minor');
		assert.equal(partChanged('^9.39.5', '^10.12.0'), 'major');
		assert.equal(partChanged('^0.19.1', '^0.19.2'), 'majorVersionZero');
		assert.equal(partChanged('^1.2.3', '^1.2.3'), 'none');
	});

	it('names the part without being thrown off by the range operator', () => {
		assert.equal(partChanged('<1.2.3', '^1.2.9'), 'patch');
		assert.equal(partChanged('>=1.2.3', '^2.0.0'), 'major');
	});

	it('treats a package with no current version as a major', () => {
		assert.equal(partChanged(null, '^1.0.0'), 'major');
		assert.equal(partChanged(undefined, '^0.1.0'), 'majorVersionZero');
	});

	it('orders the groups the way ncu does, patch then minor then major', () => {
		const groups = dependencyGroups({
			eslint: { current: '^9.39.5', upgrade: '^10.12.0' },
			'@thzero/library_common': { current: '^0.19.1', upgrade: '^0.19.2' },
			'firebase-admin': { current: '^14.4.0', upgrade: '^14.5.0' },
			marked: { current: '^18.0.12', upgrade: '^18.0.14' }
		});

		assert.deepEqual(groups, [
			{ group: 'patch', packages: [ 'marked' ] },
			{ group: 'minor', packages: [ 'firebase-admin' ] },
			{ group: 'major', packages: [ 'eslint' ] },
			{ group: 'majorVersionZero', packages: [ '@thzero/library_common' ] }
		]);
	});

	it('keeps the order the packages arrived in within a group', () => {
		const groups = dependencyGroups({
			pino: { current: '^10.3.1', upgrade: '^10.4.0' },
			axios: { current: '^1.1.0', upgrade: '^1.2.0' }
		});

		assert.deepEqual(groups, [ { group: 'minor', packages: [ 'pino', 'axios' ] } ]);
	});

	it('leaves out anything that did not change', () => {
		assert.deepEqual(dependencyGroups({ vue: { current: '^3.5.42', upgrade: '^3.5.42' } }), []);
		assert.deepEqual(dependencyGroups({}), []);
	});

	it('prints ncu headings, bold label inside the group color', () => {
		assert.equal(withColor(() => groupHeading('minor')), CYAN + BOLD + 'Minor' + UNBOLD + '   Backwards-compatible features' + RESET);
		assert.equal(withColor(() => groupHeading('major')), RED + BOLD + 'Major' + UNBOLD + '   Potentially breaking API changes' + RESET);
		assert.equal(withColor(() => groupHeading('patch')), GREEN + BOLD + 'Patch' + UNBOLD + '   Backwards-compatible bug fixes' + RESET);
		assert.equal(withColor(() => groupHeading('majorVersionZero')),
			MAGENTA + BOLD + 'Major version zero' + UNBOLD + '   Anything may change' + RESET);
	});

	it('gives the same heading text with no escapes when asked for plain', () => {
		assert.equal(groupHeading('minor', true), 'Minor   Backwards-compatible features');
		assert.equal(groupHeading('majorVersionZero', true), 'Major version zero   Anything may change');
		assert.ok(!ANSI.test(withColor(() => groupHeading('major', true))));
	});

	it('falls back to the group name for a group it does not know', () => {
		assert.equal(groupHeading('somethingElse'), 'somethingElse');
	});
});

describe('dependency check accumulate grouping', () => {
	it('nests the packages under their group heading', async () => {
		const upgrades = service()._mapCurrentVersions(
			{ 'firebase-admin': '^14.5.0', eslint: '^10.12.0' },
			{ dependencies: { 'firebase-admin': '^14.4.0' }, devDependencies: { eslint: '^9.39.5' } });

		const output = await accumulate([ { repo: 'library_server_firebase', repo_url: 'https://example.test/repo.git', upgrades: upgrades } ]);

		const consoleLines = stripAnsi(output.console).split('\n');
		const start = consoleLines.indexOf('\tRepo: library_server_firebase');
		assert.deepEqual(consoleLines.slice(start, start + 6), [
			'\tRepo: library_server_firebase',
			'\tRepo Url: https://example.test/repo.git',
			'\t\tMinor   Backwards-compatible features',
			'\t\t\tfirebase-admin: ^14.4.0 -> ^14.5.0 ',
			'\t\tMajor   Potentially breaking API changes',
			'\t\t\teslint: ^9.39.5 -> ^10.12.0 '
		]);

		const fileLines = output.file.split('\n');
		const repo = fileLines.indexOf('### [library_server_firebase](https://example.test/repo.git)');
		assert.deepEqual(fileLines.slice(repo, repo + 3), [
			'### [library_server_firebase](https://example.test/repo.git)',
			'- 🟡 **Minor**: firebase-admin `^14.4.0` -> `^14.5.0`',
			'- 🔴 **Major**: eslint `^9.39.5` -> `^10.12.0`'
		]);

		// counted regardless of which group they landed in
		assert.deepEqual(output.plugin._totals, { 'firebase-admin': 1, eslint: 1 });
	});

	it('notes a repo that has nothing to upgrade', async () => {
		const output = await accumulate([ { repo: 'library_cli', repo_url: '', upgrades: {} } ]);

		const fileLines = output.file.split('\n');
		const repo = fileLines.indexOf('### library_cli');
		assert.deepEqual(fileLines.slice(repo, repo + 2), [ '### library_cli', '_No upgrades available._' ]);
	});
});

describe('dependency check accumulate breaking changes', () => {
	const steps = () => [
		{ repo: 'repo_a', repo_url: 'a.git', upgrades: {
			eslint: { current: '^9.39.5', upgrade: '^10.12.0' },
			vue: { current: '^3.5.46', upgrade: '^3.5.47' } } },
		{ repo: 'repo_b', repo_url: 'b.git', upgrades: {
			eslint: { current: '^9.30.0', upgrade: '^10.12.0' },
			nanoid: { current: '^0.4.0', upgrade: '^0.5.0' } } }
	];

	it('calls them out across repos at the end of the console output', async () => {
		const output = await accumulate(steps());

		const lines = stripAnsi(output.console).split('\n');
		const start = lines.indexOf('🔴 Breaking Changes: 2');
		assert.ok(start > 0);
		assert.deepEqual(lines.slice(start, start + 9), [
			'🔴 Breaking Changes: 2',
			'\tMajor upgrades may break the API, review each before updating.',
			'\tMajor   Potentially breaking API changes',
			'\t\teslint',
			'\t\t\trepo_a: ^9.39.5 -> ^10.12.0 ',
			'\t\t\trepo_b: ^9.30.0 -> ^10.12.0 ',
			'\tMajor version zero   Anything may change',
			'\t\tnanoid',
			'\t\t\trepo_b: ^0.4.0 -> ^0.5.0 '
		]);
	});

	it('leads the markdown file with a red heading and lists them', async () => {
		const output = await accumulate(steps());

		assert.deepEqual(output.file.split('\n').slice(0, 12), [
			'# Dependency Check Results',
			'',
			'## 🔴 Breaking Changes: 2',
			'',
			'> [!CAUTION]',
			'> Major upgrades may break the API, review each before updating.',
			'>',
			'> - 🔴 **Major**: **eslint**',
			'>   - repo_a: `^9.39.5` -> `^10.12.0`',
			'>   - repo_b: `^9.30.0` -> `^10.12.0`',
			'> - 🟣 **Major version zero**: **nanoid**',
			'>   - repo_b: `^0.4.0` -> `^0.5.0`'
		]);
	});

	it('ends the markdown file with the totals', async () => {
		const output = await accumulate(steps());

		const lines = output.file.split('\n');
		const start = lines.indexOf('## Totals');
		assert.deepEqual(lines.slice(start, start + 10), [
			'## Totals',
			'',
			'- **Total:** 2',
			'- **Total Upgrades:** 2',
			'',
			'| Dependency | Version | Repos |',
			'| --- | --- | ---: |',
			'| eslint | `^10.12.0` | 2 |',
			'| vue | `^3.5.47` | 1 |',
			'| nanoid | `^0.5.0` | 1 |'
		]);
	});

	it('lists each version being updated to when the repos differ', async () => {
		const output = await accumulate([
			{ repo: 'repo_a', repo_url: 'a.git', upgrades: { vue: { current: '^3.5.46', upgrade: '^3.5.47' } } },
			{ repo: 'repo_b', repo_url: 'b.git', upgrades: { vue: { current: '^3.4.0', upgrade: '^3.5.47' } } },
			{ repo: 'repo_c', repo_url: 'c.git', upgrades: { vue: { current: '~3.4.0', upgrade: '~3.4.38' } } } ]);

		assert.ok(output.file.split('\n').includes('| vue | `^3.5.47`, `~3.4.38` | 3 |'));
	});

	it('is yellow when only 0.x upgrades may break', async () => {
		const output = await accumulate([
			{ repo: 'repo_a', repo_url: 'a.git', upgrades: {
				vue: { current: '^3.5.46', upgrade: '^3.5.47' },
				nanoid: { current: '^0.4.0', upgrade: '^0.5.0' } } } ]);

		const lines = stripAnsi(output.console).split('\n');
		const start = lines.indexOf('🟡 Breaking Changes: Possible (1)');
		assert.ok(start > 0);
		assert.equal(lines[start + 1], '\tOnly 0.x upgrades, where any change may break.');

		assert.deepEqual(output.file.split('\n').slice(2, 10), [
			'## 🟡 Breaking Changes: Possible (1)',
			'',
			'> [!WARNING]',
			'> Only 0.x upgrades, where any change may break.',
			'>',
			'> - 🟣 **Major version zero**: **nanoid**',
			'>   - repo_a: `^0.4.0` -> `^0.5.0`',
			''
		]);
	});

	// minor upgrades are backwards-compatible, so they do not turn it yellow
	it('is green when there are only patch and minor upgrades', async () => {
		const output = await accumulate([
			{ repo: 'repo_a', repo_url: 'a.git', upgrades: {
				vue: { current: '^3.5.46', upgrade: '^3.5.47' },
				'vue-router': { current: '^5.5.3', upgrade: '^5.6.1' } } } ]);

		const lines = stripAnsi(output.console).split('\n');
		const start = lines.indexOf('🟢 Breaking Changes: None');
		assert.ok(start > 0);
		assert.equal(lines[start + 1], '\tEvery upgrade is a backwards-compatible patch or minor update.');

		assert.deepEqual(output.file.split('\n').slice(2, 6), [
			'## 🟢 Breaking Changes: None',
			'',
			'Every upgrade is a backwards-compatible patch or minor update.',
			''
		]);
	});

	it('is green and up to date when there is nothing to upgrade', async () => {
		const output = await accumulate([ { repo: 'repo_a', repo_url: 'a.git', upgrades: {} } ]);

		assert.deepEqual(output.file.split('\n').slice(2, 5), [
			'## 🟢 Breaking Changes: None',
			'',
			'Everything is up to date.'
		]);
	});

	it('counts only the repos that have something to upgrade', async () => {
		const output = await accumulate([
			{ repo: 'repo_a', repo_url: 'a.git', upgrades: { vue: { current: '^3.5.46', upgrade: '^3.5.47' } } },
			{ repo: 'repo_b', repo_url: 'b.git', upgrades: {} } ]);

		const lines = output.file.split('\n');
		assert.ok(lines.includes('- **Total:** 2'));
		assert.ok(lines.includes('- **Total Upgrades:** 1'));
	});
});

describe('dependency update accumulate', () => {
	it('listens on the dependency update step and writes its own file', () => {
		const plugin = new DependencyUpdateAccumulatePluginBuildService();
		assert.equal(plugin.tag, 'dependencyUpdateAccumulate');
		assert.ok(plugin.hasAction('correlation', 'dependency-update'));
		assert.ok(!plugin.hasAction('correlation', 'dependency-check'));
		assert.equal(plugin._outputExtension, 'md');
	});

	it('matches the step the update action hands its upgrades to', () => {
		const action = new NcuDependencyUpdateActionBuildService();
		assert.ok(new DependencyUpdateAccumulatePluginBuildService().hasAction('correlation', action._step));
	});

	it('reports the applied updates, breaking ones first', async () => {
		const output = await accumulate([
			{ repo: 'repo_a', repo_url: 'a.git', upgrades: {
				eslint: { current: '^9.39.5', upgrade: '^10.12.0' },
				vue: { current: '^3.5.46', upgrade: '^3.5.47' } } },
			{ repo: 'repo_b', repo_url: '', upgrades: {} } ], DependencyUpdateAccumulatePluginBuildService);

		const lines = output.file.split('\n');
		assert.deepEqual(lines.slice(0, 10), [
			'# Dependency Update Results',
			'',
			'## 🔴 Breaking Changes: 1',
			'',
			'> [!CAUTION]',
			'> Major updates were applied and may break the API, review each repo.',
			'>',
			'> - 🔴 **Major**: **eslint**',
			'>   - repo_a: `^9.39.5` -> `^10.12.0`',
			''
		]);
		assert.ok(lines.includes('- 🟢 **Patch**: vue `^3.5.46` -> `^3.5.47`'));
		assert.deepEqual(lines.slice(lines.indexOf('### repo_b'), lines.indexOf('### repo_b') + 2), [ '### repo_b', '_No updates applied._' ]);
		assert.ok(lines.includes('- **Total Updated:** 1'));

		assert.ok(stripAnsi(output.console).split('\n').includes('Dependency Update Results'));
	});

	it('says nothing was updated when no repo changed', async () => {
		const output = await accumulate([ { repo: 'repo_a', repo_url: 'a.git', upgrades: {} } ], DependencyUpdateAccumulatePluginBuildService);

		assert.deepEqual(output.file.split('\n').slice(2, 5), [
			'## 🟢 Breaking Changes: None',
			'',
			'Nothing was updated.'
		]);
	});
});
