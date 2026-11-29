import '@thzero/library_common/utility/string.js';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import Response from '@thzero/library_common/response/index.js';
import LibraryMomentUtility from '@thzero/library_common/utility/moment.js';

import { BuildLog } from '../../service/build.js';
import { buildSummary, describeFailure, formatDuration, formatSummary } from '../../service/utility/summary.js';

LibraryMomentUtility.initDateTime();

function buildLog(repos, args) {
	const log = new BuildLog({ name: 'default', repos: repos }, args || {});
	log.persist = false;
	return log;
}

function runRepo(log, name, steps, failAt, dirty) {
	log.add(name);
	for (const action of steps) {
		log.step(name, action);
		if (action === failAt) {
			log.stepFailure(name, action, dirty);
			return;
		}
		log.stepSuccess(name, action, dirty);
	}
}

describe('describeFailure', () => {
	it('collects message, error, and generic errors without repeats', () => {
		const response = Response.error('Clazz', 'method', 'Merge blocked.', new Error('409 conflict'), null, null, 'c');
		response.addGeneric('409 conflict', 'x');
		const failure = describeFailure(response);
		assert.equal(failure.reason, 'Merge blocked.; 409 conflict');
		assert.equal(failure.source, 'Clazz.method');
	});

	it('handles a missing response', () => {
		assert.equal(describeFailure(null).reason, 'No response was returned.');
	});
});

describe('formatDuration', () => {
	it('picks a unit by size', () => {
		assert.equal(formatDuration(850), '850ms');
		assert.equal(formatDuration(12300), '12.3s');
		assert.equal(formatDuration(252000), '4m 12s');
		assert.equal(formatDuration(3723000), '1h 2m 3s');
		assert.equal(formatDuration(null), '-');
	});
});

describe('buildSummary', () => {
	const repos = [
		{ repo: 'a' },
		{ name: 'group', repos: [{ repo: 'b', wait: false }, { repo: 'c', wait: false }] },
		{ repo: 'd' }
	];

	it('counts a clean run', () => {
		const log = buildLog(repos);
		for (const name of ['a', 'b', 'c', 'd']) {
			runRepo(log, name, ['clone', 'status'], null, name === 'b');
			log.success(name);
		}
		log.complete(Response.success('c'));

		const summary = log.summary;
		assert.equal(summary.success, true);
		assert.deepEqual(summary.repos, { total: 4, processed: 4, succeeded: 4, failed: 0, notRun: 0, changed: 1 });
		assert.deepEqual(summary.changed, ['b']);
		assert.deepEqual(summary.steps.map(l => [l.action, l.succeeded, l.failed]), [['clone', 4, 0], ['status', 4, 0]]);
		assert.equal(summary.failures.length, 0);
		assert.equal(typeof summary.durationMs, 'number');
	});

	it('reports the failed repo, its step and reason, and what never ran', () => {
		const log = buildLog(repos);
		runRepo(log, 'a', ['clone', 'merge'], null, true);
		log.success('a');
		runRepo(log, 'b', ['clone', 'merge'], 'merge', true);
		const response = Response.error('GitHub', '_pullRequest', 'Pull request could not be merged.', null, null, null, 'c');
		const failure = describeFailure(response);
		log.failure('b', failure.reason, failure.code, failure.source);
		runRepo(log, 'c', ['clone'], null, false);
		log.success('c');
		log.complete(response);

		const summary = log.summary;
		assert.equal(summary.success, false);
		assert.equal(summary.repos.failed, 1);
		assert.deepEqual(summary.notRun, ['d']);
		assert.deepEqual(summary.failures, [{ repo: 'b', step: 'merge', reason: 'Pull request could not be merged.', source: 'GitHub._pullRequest', code: null }]);
		assert.equal(summary.buildFailure, null);

		const step = log.get('b').steps.find(l => l.action === 'merge');
		assert.equal(step.failed, true);
		assert.equal(step.reason, 'Pull request could not be merged.');
	});

	it('reports a failure that is not tied to a repo', () => {
		const log = buildLog([]);
		log.complete(Response.error('BuildService', 'process', 'No repos match the filter.', null, null, null, 'c'));
		assert.equal(log.summary.success, false);
		assert.equal(log.summary.buildFailure.reason, 'No repos match the filter.');
	});

	it('never reports success while a repo failed', () => {
		const log = buildLog([{ repo: 'a' }]);
		runRepo(log, 'a', ['clone'], 'clone');
		log.failure('a', 'boom');
		assert.equal(buildSummary(Object.assign(log, { result: { success: true } })).success, false);
	});
});

describe('formatSummary', () => {
	it('renders the result, failures, and not run sections', () => {
		const log = buildLog([{ repo: 'a' }, { repo: 'b' }], { dryRun: true, filter: ['a*', 'b'] });
		runRepo(log, 'a', ['clone'], 'clone');
		log.failure('a', 'clone exploded', null, 'Git._process');
		log.complete(Response.error(null, null, 'clone exploded', null, null, null, 'c'));

		const { plain } = formatSummary(log.summary, { logFile: 'logs/x.json' });
		assert.match(plain, /Result: +FAILED \(dry run\)/);
		assert.match(plain, /Filter: +a\*, b/);
		assert.match(plain, /Failures \(1\)/);
		assert.match(plain, /step: +clone/);
		assert.match(plain, /reason: +clone exploded/);
		assert.match(plain, /source: +Git\._process/);
		assert.match(plain, /Not run \(1\)/);
		assert.match(plain, /Full log: +logs\/x\.json/);
		assert.ok(!plain.includes('\u001b['), 'the plain copy carries no color codes');
	});
});
