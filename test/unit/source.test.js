import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import fs from 'fs';
import path from 'path';

import ActionBuildService from '../../service/action/index.js';
import GitHubPullRequestSourceActionBuildService from '../../service/action/github/pullRequest.js';
import LicenseActionBuildService from '../../service/action/license.js';
import PublishPackageNpmActionBuildService from '../../service/action/npm/publishPackage.js';
import SourceCleanActionBuildService from '../../service/action/source/clean.js';
import SourceCopyActionBuildService from '../../service/action/source/copy.js';

import { logger, tempDir, Response } from '../helpers.js';

function config(values) {
	return { get: (key, defaultValue) => (key in values ? values[key] : defaultValue) };
}

describe('license year', () => {
	// Any NNNN-NNNN in the file used to be rewritten, not just the copyright.
	it('only changes the range on a copyright line', async () => {
		const dir = tempDir('license-lines');
		const text = [
			'MIT License',
			'',
			'Copyright (c) 2020-2024 thZero.com',
			'',
			'Covers releases 2018-2019 of the original work.'
		].join('\n');
		fs.writeFileSync(path.join(dir, 'license.md'), text);

		const service = new LicenseActionBuildService();
		service._logger = logger();
		const response = await service._process('correlation', { args: { year: 2026 } }, { repo: 'fixture', path: dir }, 0);

		assert.ok(Response.hasSucceeded(response));
		const after = fs.readFileSync(path.join(dir, 'license.md'), 'utf8');
		assert.ok(after.includes('Copyright (c) 2020-2026 thZero.com'));
		assert.ok(after.includes('releases 2018-2019'), 'a range off the copyright line is left alone');
	});
});

describe('source clean and copy', () => {
	it('removes the source and publish folders for the repo', async () => {
		const root = tempDir('clean');
		const source = path.join(root, 'source', 'fixture');
		const publish = path.join(root, 'publish', 'fixture');
		fs.mkdirSync(path.join(source, 'nested'), { recursive: true });
		fs.mkdirSync(publish, { recursive: true });
		fs.writeFileSync(path.join(source, 'nested', 'file.txt'), 'x');

		const service = new SourceCleanActionBuildService();
		service._logger = logger();
		const response = await service._process('correlation', { pathCwd: root }, { repo: 'fixture', path: source }, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.ok(!fs.existsSync(source));
		assert.ok(!fs.existsSync(publish));
	});

	it('copies the source without .git or node_modules', async () => {
		const from = tempDir('copy-from');
		const repoFrom = path.join(from, 'fixture');
		fs.mkdirSync(path.join(repoFrom, 'src'), { recursive: true });
		fs.mkdirSync(path.join(repoFrom, '.git'), { recursive: true });
		fs.mkdirSync(path.join(repoFrom, 'node_modules', 'dep'), { recursive: true });
		fs.writeFileSync(path.join(repoFrom, 'src', 'index.js'), 'x');
		fs.writeFileSync(path.join(repoFrom, '.git', 'HEAD'), 'x');
		fs.writeFileSync(path.join(repoFrom, 'node_modules', 'dep', 'index.js'), 'x');

		const to = path.join(tempDir('copy-to'), 'fixture');
		const service = new SourceCopyActionBuildService();
		service._logger = logger();
		const response = await service._process('correlation', { args: { source: from } }, { repo: 'fixture', path: to }, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.ok(fs.existsSync(path.join(to, 'src', 'index.js')));
		assert.ok(!fs.existsSync(path.join(to, '.git')));
		assert.ok(!fs.existsSync(path.join(to, 'node_modules')));
	});
});

describe('branches', () => {
	const service = new ActionBuildService();

	it('works on the repo branch, then --branch, then dev', () => {
		assert.equal(service._branchHead({ args: { branch: 'feature' } }, { branch: 'mine' }), 'mine');
		assert.equal(service._branchHead({ args: { branch: 'feature' } }, {}), 'feature');
		assert.equal(service._branchHead({ args: {} }, {}), 'dev');
		assert.equal(service._branchHead(), 'dev');
	});

	it('merges into the repo branchBase, then master', () => {
		assert.equal(service._branchBase({ branchBase: 'main' }), 'main');
		assert.equal(service._branchBase({}), 'master');
		assert.equal(service._branchBase(), 'master');
	});

	// The pull request was always dev -> master, whatever had been cloned.
	it('opens the pull request between the repo branches', async () => {
		const calls = [];
		const instance = new GitHubPullRequestSourceActionBuildService();
		instance._logger = logger();
		instance._config = config({ owner: 'thzero' });
		instance._octokit = {
			request: async (route, params) => {
				calls.push({ route: route, params: params });
				if (route.startsWith('POST'))
					return { status: 201, data: { number: 3, head: { sha: 'abc' } } };
				return { status: 200, data: { sha: 'def' } };
			}
		};

		const response = await instance._process('correlation', { args: {} },
			{ repo: 'library_common', label: 'x', branch: 'next', branchBase: 'main' }, 0);

		assert.ok(Response.hasSucceeded(response));
		const create = calls.find(l => l.route.startsWith('POST'));
		assert.equal(create.params.head, 'next');
		assert.equal(create.params.base, 'main');
	});
});

describe('tokens', () => {
	// Both tokens were required at startup, so a dependency check or a dry run
	// could not run without them.
	it('creates the github client only when it is first used', () => {
		const instance = new GitHubPullRequestSourceActionBuildService();
		instance._config = config({ tokens: { github: 'ghp_x' } });
		assert.equal(instance._octokit, null);

		const client = instance._github();
		assert.ok(client);
		assert.equal(instance._github(), client, 'the client is reused');
	});

	it('explains a missing github token', () => {
		const instance = new GitHubPullRequestSourceActionBuildService();
		instance._config = config({});
		assert.throws(() => instance._github(), /No github token.*GITHUB_TOKEN/);
	});

	it('runs a dry run pull request without a github token', async () => {
		const instance = new GitHubPullRequestSourceActionBuildService();
		instance._logger = logger();
		instance._config = config({});
		const response = await instance._process('correlation', { args: { dryRun: true } }, { repo: 'x', label: 'y' }, 0);
		assert.ok(Response.hasSucceeded(response));
	});

	it('fails the publish, rather than throwing, without an npm token', async () => {
		const instance = new PublishPackageNpmActionBuildService();
		instance._logger = logger();
		instance._config = config({});
		instance._checkVersion = async () => ({ success: true });

		const response = await instance._process('correlation', {}, { repo: 'fixture', pathPublish: tempDir('npm-notoken') }, 0);
		assert.ok(Response.hasFailed(response));
		assert.match(response.err.message, /No npm token.*NPM_TOKEN/);
	});

	it('reads the npm token from the config on first use', () => {
		const instance = new PublishPackageNpmActionBuildService();
		instance._config = config({ tokens: { npm: 'npm_x' } });
		assert.equal(instance._npmEnv({ token: true }).NPM_TOKEN, 'npm_x');
	});
});
