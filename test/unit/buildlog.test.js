import '@thzero/library_common/utility/string.js';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import fs from 'fs';
import path from 'path';

import LibraryMomentUtility from '@thzero/library_common/utility/moment.js';

import { BuildLog } from '../../service/build.js';

import { tempDir } from '../helpers.js';

LibraryMomentUtility.initDateTime();

function persisted() {
	const log = new BuildLog({ name: 'default', repos: [{ repo: 'a' }] }, {});
	log.logDir = path.join(tempDir('buildlog'), 'logs');
	return log;
}

function read(log) {
	return JSON.parse(fs.readFileSync(log.filePath, 'utf8'));
}

describe('build log', () => {
	it('writes into its log folder, creating it', () => {
		const log = persisted();
		log.add('a');
		assert.ok(fs.existsSync(log.filePath));
		assert.equal(path.dirname(log.filePath), log.logDir);
	});

	// Every step used to rewrite the whole log; it is now saved when a repo
	// starts, finishes or fails.
	it('does not rewrite the file for each step', () => {
		const log = persisted();
		log.add('a');
		const before = fs.readFileSync(log.filePath, 'utf8');

		log.step('a', 'clone');
		log.stepSuccess('a', 'clone', false);
		assert.equal(fs.readFileSync(log.filePath, 'utf8'), before);

		log.success('a');
		const saved = read(log);
		assert.equal(saved.repoResults[0].success, true);
		assert.equal(saved.repoResults[0].steps[0].action, 'clone');
	});

	it('saves the failing step when a repo fails', () => {
		const log = persisted();
		log.add('a');
		log.step('a', 'clone');
		log.failure('a', 'boom');
		const saved = read(log);
		assert.equal(saved.repoResults[0].reason, 'boom');
		assert.equal(saved.repoResults[0].steps[0].failed, true);
	});

	// pluginsAvailable holds live services; it was deep cloned on every save.
	it('never serializes the plugins, the persist flag or the log folder', () => {
		const log = persisted();
		const service = { name: 'plugin' };
		service.self = service;
		log.pluginsAvailable = [ service ];
		log.add('a');

		const saved = read(log);
		assert.equal(saved.pluginsAvailable, undefined);
		assert.equal(saved.persist, undefined);
		assert.equal(saved.logDir, undefined);
		assert.equal(saved.name, 'default');
	});

	it('writes nothing when not persisted', () => {
		const log = persisted();
		log.persist = false;
		log.add('a');
		assert.ok(!fs.existsSync(log.logDir));
	});
});
