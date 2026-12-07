import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import fs from 'fs';
import path from 'path';

import GitCloneSourceActionBuildService from '../../service/action/git/sourceClone.js';
import GitCommitSourceActionBuildService from '../../service/action/git/sourceCommit.js';
import GitPublishCloneSourceActionBuildService from '../../service/action/git/sourcePublishClone.js';
import GitHubPullRequestSourceActionBuildService from '../../service/action/github/pullRequest.js';
import LicenseActionBuildService from '../../service/action/license.js';
import PublishActionBuildService from '../../service/action/publish.js';
import PublishPackageNpmActionBuildService from '../../service/action/npm/publishPackage.js';
import NpmFetchDependencyPublishActionBuildService from '../../service/action/npm/publishDependencyFetch.js';

import { logger, tempDir, gitRepo, gitBranch, gitCommitCount, writePackage, BuildLogStub, Response } from '../helpers.js';

const forbidden = (what) => ({ process: async () => { throw Error(what + ' must not run'); } });

describe('source clone', () => {
	// The clone target used to be repo.pathPublish, which is not set yet at
	// clone time. simple-git drops an undefined directory, so git fell back to
	// the url basename - correct only while every repo key matches its url.
	it('clones into repo.path even when the repo key differs from the url basename', async () => {
		const root = tempDir('clone');
		const upstream = gitRepo(root + '/upstream_project', 'dev');
		const sourceDir = root + '/source';
		fs.mkdirSync(sourceDir);

		const service = new GitCloneSourceActionBuildService();
		service._logger = logger();

		const repo = { repo: 'renamed_local', repo_url: upstream, pathCwd: sourceDir, path: sourceDir + '/renamed_local' };
		const response = await service._process('correlation', { args: { branch: 'dev' } }, repo, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.ok(fs.existsSync(repo.path + '/marker.txt'), 'the clone should land in repo.path');
		assert.ok(!fs.existsSync(sourceDir + '/upstream_project'), 'no fallback to the url basename');
		assert.equal(gitBranch(repo.path), 'dev');
	});

	it('fails when the repo url is missing', async () => {
		const service = new GitCloneSourceActionBuildService();
		service._logger = logger();
		const response = await service._process('correlation', { args: {} },
			{ repo: 'x', pathCwd: tempDir('clone-nourl'), path: 'unused' }, 0);
		assert.ok(Response.hasFailed(response));
	});
});

describe('source commit', () => {
	it('does not re-init an existing clone', () => {
		const source = fs.readFileSync(new URL('../../service/action/git/sourceCommit.js', import.meta.url), 'utf8');
		assert.ok(!source.includes('git.init()'));
	});

	it('commits nothing during a dry run and reports what it would have committed', async () => {
		const dir = gitRepo(tempDir('commit'));
		fs.writeFileSync(path.join(dir, 'marker.txt'), 'changed');
		fs.writeFileSync(path.join(dir, 'added.txt'), 'new');

		const service = new GitCommitSourceActionBuildService();
		const log = logger();
		service._logger = log;

		const before = gitCommitCount(dir);
		const response = await service._process('correlation', { args: { dryRun: true } },
			{ repo: 'fixture', path: dir, label: 'major version update' }, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.equal(gitCommitCount(dir), before);
		assert.ok(log.has("would commit 2 file(s) with the label 'major version update'"));
		assert.equal(fs.readFileSync(path.join(dir, 'marker.txt'), 'utf8'), 'changed');
	});
});

describe('publish', () => {
	it('resolves pathPublish once, to <cwd>/publish/<repo>', async () => {
		const dir = tempDir('publish-path');
		const pathPackage = writePackage(dir, '1.0.0');

		const seen = [];
		const capture = { process: async (correlationId, buildLog, repo) => { seen.push(repo.pathPublish); return Response.success('c'); } };

		const service = new PublishActionBuildService();
		service._logger = logger();
		service._servicePublishCloneSource = capture;
		service._serviceDependencyFetchPublish = capture;
		service._servicePackagePublish = capture;

		const buildLog = new BuildLogStub({});
		buildLog.pathCwd = dir;
		buildLog.buildType = { actions: ['publish'] };

		const repo = { repo: 'library_common', scope: '@thzero', dirty: true, pathPackage: pathPackage };
		await service._process('correlation', buildLog, repo, 0);

		const expected = path.join(dir, 'publish', 'library_common');
		assert.equal(repo.pathPublish, expected);
		assert.ok(seen.every(l => l === expected), 'every sub-action sees the same path');
		assert.ok(fs.existsSync(path.join(dir, 'publish')));
	});

	// npm never ships node_modules in the tarball, so the install only matters
	// for a repo with a prepare or prepack script.
	it('skips the dependency install unless the build type asks for it', async () => {
		const dir = tempDir('publish-install');
		const pathPackage = writePackage(dir, '1.0.0');

		const service = new PublishActionBuildService();
		service._logger = logger();
		service._servicePublishCloneSource = { process: async () => Response.success('c') };
		service._serviceDependencyFetchPublish = forbidden('npm install');
		service._servicePackagePublish = { process: async () => Response.success('c') };

		const buildLog = new BuildLogStub({});
		buildLog.pathCwd = dir;
		buildLog.buildType = { actions: ['publish'] };

		const response = await service._process('correlation', buildLog,
			{ repo: 'library_common', dirty: true, pathPackage: pathPackage }, 0);

		assert.ok(Response.hasSucceeded(response));
	});

	it('runs the dependency install when the build type names it', async () => {
		const dir = tempDir('publish-install-on');
		const pathPackage = writePackage(dir, '1.0.0');

		let ran = false;
		const service = new PublishActionBuildService();
		service._logger = logger();
		service._servicePublishCloneSource = { process: async () => Response.success('c') };
		service._serviceDependencyFetchPublish = { process: async () => { ran = true; return Response.success('c'); } };
		service._servicePackagePublish = { process: async () => Response.success('c') };

		const buildLog = new BuildLogStub({});
		buildLog.pathCwd = dir;
		buildLog.buildType = { actions: ['publish', 'publishDependencyFetch'] };

		await service._process('correlation', buildLog,
			{ repo: 'library_common', dirty: true, pathPackage: pathPackage }, 0);

		assert.equal(ran, true);
	});

	it('publishes nothing during a dry run and names the package', async () => {
		const dir = tempDir('publish-dry');
		const pathPackage = writePackage(dir, '1.0.0');

		const service = new PublishActionBuildService();
		const log = logger();
		service._logger = log;
		service._servicePublishCloneSource = forbidden('the publish clone');
		service._serviceDependencyFetchPublish = forbidden('npm install');
		service._servicePackagePublish = forbidden('npm publish');

		const buildLog = new BuildLogStub({ dryRun: true });
		buildLog.pathCwd = dir;
		buildLog.buildType = { actions: ['publish'] };

		const response = await service._process('correlation', buildLog,
			{ repo: 'library_common', scope: '@thzero', dirty: true, pathPackage: pathPackage }, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.ok(log.has("would publish '@thzero/library_common@1.0.0' to npm"));
	});

	it('skips a repo that is not dirty', async () => {
		const service = new PublishActionBuildService();
		service._logger = logger();
		service._servicePublishCloneSource = forbidden('the publish clone');
		service._serviceDependencyFetchPublish = forbidden('npm install');
		service._servicePackagePublish = forbidden('npm publish');

		const buildLog = new BuildLogStub({});
		buildLog.pathCwd = tempDir('publish-clean');
		buildLog.buildType = { actions: ['publish'] };

		assert.ok(Response.hasSucceeded(await service._process('correlation', buildLog,
			{ repo: 'library_common', dirty: false }, 0)));
	});

	it('clone does not append the repo name a second time', async () => {
		const root = tempDir('publish-clone');
		const upstream = gitRepo(root + '/upstream', 'master');
		const target = root + '/publish/library_common';
		fs.mkdirSync(root + '/publish', { recursive: true });

		const service = new GitPublishCloneSourceActionBuildService();
		service._logger = logger();

		const repo = { repo: 'library_common', repo_url: upstream, pathPublish: target };
		const response = await service._process('correlation', { args: {} }, repo, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.equal(repo.pathPublish, target);
		assert.ok(fs.existsSync(target + '/marker.txt'));
		assert.ok(!fs.existsSync(target + '/library_common'), 'no doubled <repo>/<repo> directory');
	});
});

describe('license', () => {
	async function update(label, year) {
		const dir = tempDir('license');
		fs.writeFileSync(path.join(dir, 'license.md'), 'Copyright (c) 2020-2024 thZero');

		const service = new LicenseActionBuildService();
		service._logger = logger();

		const repo = { repo: 'fixture', path: dir, label: label };
		const response = await service._process('correlation', { args: { year: year } }, repo, 0);
		return { response: response, repo: repo, text: fs.readFileSync(path.join(dir, 'license.md'), 'utf8') };
	}

	it('updates the copyright year range and marks the repo dirty', async () => {
		const { text, repo } = await update(undefined, 2026);
		assert.equal(text, 'Copyright (c) 2020-2026 thZero');
		assert.equal(repo.dirty, true);
	});

	it('supplies a label when none was given', async () => {
		assert.equal((await update(undefined, 2026)).repo.label, 'copyright update');
	});

	it('keeps an explicit --label', async () => {
		assert.equal((await update('my release label', 2026)).repo.label, 'my release label');
	});

	it('succeeds when there is no license file', async () => {
		const service = new LicenseActionBuildService();
		service._logger = logger();
		assert.ok(Response.hasSucceeded(await service._process('correlation', { args: {} },
			{ repo: 'fixture', path: tempDir('license-none') }, 0)));
	});
});

describe('pull request', () => {
	function service(request) {
		const instance = new GitHubPullRequestSourceActionBuildService();
		instance._logger = logger();
		instance._config = { get: () => 'thzero' };
		instance._octokit = { request: request };
		return instance;
	}

	// These branches used to reference bare `pullNumber` / `pull_number`.
	it('returns the existing pull number without calling github again', async () => {
		const instance = service(() => { throw Error('octokit must not be called'); });
		const response = await instance._pullRequestCreate('correlation',
			{ repo: 'library_common', pullNumber: 7, label: 'x' }, { commited: false }, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.equal(response.results, 7);
	});

	it('reports the repo when creation fails', async () => {
		const instance = service(async () => ({ status: 500 }));
		const response = await instance._pullRequestCreate('correlation',
			{ repo: 'library_common', label: 'x' }, { commited: false }, 0);

		assert.ok(Response.hasFailed(response));
		assert.match(response.err.message, /create a pull request for 'library_common'/);
	});

	it('reports the pull number when the merge fails', async () => {
		const instance = service(async () => ({ status: 500 }));
		const response = await instance._pullRequestMerge('correlation',
			{ repo: 'library_common', pullNumber: 42, label: 'x' }, { merged: false }, 0);

		assert.ok(Response.hasFailed(response));
		assert.match(response.err.message, /merge pull request '42'/);
	});

	function merging() {
		const calls = [];
		const instance = service(async (route) => {
			calls.push(route);
			if (route.startsWith('POST'))
				return { status: 201, data: { number: 5 } };
			if (route.startsWith('PUT'))
				return { status: 200, data: {} };
			throw Error('unexpected route ' + route);
		});
		instance.waited = false;
		instance.checkPasses = true;
		instance._checkWorkflow = async (correlationId, repo, status) => {
			instance.waited = true;
			instance.mergedBeforeWait = calls.some(l => l.startsWith('PUT'));
			if (!instance.checkPasses)
				return instance._error('test', '_checkWorkflow', 'tests failed', null, null, null, correlationId);
			return instance._successResponse(status, correlationId);
		};
		instance.calls = calls;
		return instance;
	}

	// The wait used to come after the merge, and never ran at all because
	// _pullRequest returned a bare true; the tests now gate the merge.
	it('waits on the pull request tests before merging when the repo asks to', async () => {
		const instance = merging();
		const response = await instance._process('correlation', { args: {} },
			{ repo: 'library_common', label: 'x', wait: true }, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.equal(instance.waited, true);
		assert.equal(instance.mergedBeforeWait, false, 'the merge must wait for the tests');
		assert.equal(response.results.commited, true);
		assert.equal(response.results.merged, true);
		assert.equal(response.results.pullNumber, 5);
		assert.equal(response.results.completed, true);
	});

	it('leaves the pull request unmerged when its tests fail', async () => {
		const instance = merging();
		instance.checkPasses = false;
		const response = await instance._process('correlation', { args: {} },
			{ repo: 'library_common', label: 'x', wait: true }, 0);

		assert.ok(Response.hasFailed(response));
		assert.ok(!instance.calls.some(l => l.startsWith('PUT')), 'no merge after failing tests');
	});

	it('does not wait on the workflow when the repo does not ask to', async () => {
		const instance = merging();
		const response = await instance._process('correlation', { args: {} },
			{ repo: 'library_common', label: 'x', wait: false }, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.equal(instance.waited, false);
		assert.equal(response.results.merged, true);
		assert.equal(response.results.completed, true);
	});

	function rejected422(message) {
		const err = Error('Validation Failed');
		err.status = 422;
		err.response = { data: { message: 'Validation Failed', errors: [{ resource: 'PullRequest', code: 'custom', message: message }] } };
		return err;
	}

	// A 422 for an open pull request was read as 'no commits', so the open
	// pull request was never merged.
	it('merges the open pull request when one already exists', async () => {
		const calls = [];
		const instance = service(async (route, params) => {
			calls.push({ route: route, params: params });
			if (route.startsWith('POST'))
				throw rejected422('A pull request already exists for thzero:dev.');
			if (route.startsWith('GET /repos/{owner}/{repo}/pulls'))
				return { status: 200, data: [{ number: 12 }] };
			if (route.startsWith('PUT'))
				return { status: 200, data: { sha: 'abc123', merged: true } };
			throw Error('unexpected route ' + route);
		});

		const response = await instance._process('correlation', { args: {} }, { repo: 'library_common', label: 'x', wait: false }, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.equal(response.results.pullNumber, 12);
		assert.equal(response.results.merged, true);
		assert.equal(response.results.mergeSha, 'abc123');
		const lookup = calls.find(l => l.route.startsWith('GET'));
		assert.equal(lookup.params.head, 'thzero:dev');
		assert.equal(lookup.params.base, 'master');
		assert.equal(lookup.params.state, 'open');
		assert.equal(calls.find(l => l.route.startsWith('PUT')).params.pull_number, 12);
	});

	it('fails when github reports an open pull request it then cannot find', async () => {
		const instance = service(async (route) => {
			if (route.startsWith('POST'))
				throw rejected422('A pull request already exists for thzero:dev.');
			return { status: 200, data: [] };
		});

		const response = await instance._process('correlation', { args: {} }, { repo: 'library_common', label: 'x' }, 0);
		assert.ok(Response.hasFailed(response));
	});

	it('skips the merge when there are no commits', async () => {
		const instance = service(async (route) => {
			if (route.startsWith('POST'))
				throw rejected422('No commits between master and dev');
			throw Error('nothing else must be called, got ' + route);
		});

		const response = await instance._process('correlation', { args: {} }, { repo: 'library_common', label: 'x' }, 0);
		assert.ok(Response.hasSucceeded(response));
		assert.equal(response.results.merged, false);
	});

	it('fails on any other validation error', async () => {
		const instance = service(async () => { throw rejected422('Head sha cannot be blank'); });

		const response = await instance._process('correlation', { args: {} }, { repo: 'library_common', label: 'x' }, 0);
		assert.ok(Response.hasFailed(response));
	});

	it('makes no github calls during a dry run', async () => {
		const instance = service(() => { throw Error('octokit must not be called during a dry run'); });
		const log = logger();
		instance._logger = log;

		const response = await instance._process('correlation', { args: { dryRun: true } },
			{ repo: 'library_common', label: 'workflow updates' }, 0);

		assert.ok(Response.hasSucceeded(response));
		assert.ok(log.has('would create a github pull request'));
		assert.ok(log.has('and merge it'));
	});
});

describe('workflow polling', () => {
	const SHA = 'abc123';

	function withFakeClock(fn) {
		let clock = 1000000;
		const realSetTimeout = globalThis.setTimeout;
		const realNow = Date.now;
		globalThis.setTimeout = (callback, ms) => { clock += ms; return realSetTimeout(callback, 0); };
		Date.now = () => clock;
		const restore = () => { globalThis.setTimeout = realSetTimeout; Date.now = realNow; };
		return fn(() => clock).finally(restore);
	}

	function service(listRuns, runStatus, conclusion) {
		let calls = 0;
		const instance = new GitHubPullRequestSourceActionBuildService();
		instance._logger = logger();
		instance._config = { get: () => 'thzero' };
		instance.listParams = [];
		instance._octokit = {
			request: async (route, params) => {
				calls++;
				if (!route.includes('runs/{run_id}'))
					instance.listParams.push(params);
				if (route.includes('runs/{run_id}'))
					return { status: 200, data: { status: runStatus(calls), conclusion: conclusion ?? 'success' } };
				return { status: 200, data: { workflow_runs: listRuns(calls) } };
			}
		};
		instance.calls = () => calls;
		return instance;
	}

	// The run is queued asynchronously, so the old code often looked before it
	// existed, found nothing, and skipped the wait entirely.
	it('finds a run that starts after the merge', async () => {
		const instance = service(n => n >= 3 ? [{ id: 7, status: 'queued', head_sha: SHA }] : [], () => 'completed');
		await withFakeClock(async () => {
			assert.ok(Response.hasSucceeded(await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0)));
		});
	});

	it('gives up when no run ever starts', async () => {
		const instance = service(() => [], () => 'completed');
		await withFakeClock(async () => {
			assert.ok(Response.hasSucceeded(await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0)));
		});
	});

	it('does not sleep before the first status check', async () => {
		const instance = service(() => [{ id: 7, status: 'in_progress', head_sha: SHA }], () => 'completed');
		await withFakeClock(async (clock) => {
			const start = clock();
			await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0);
			assert.equal(clock() - start, 0, 'a finished workflow should cost no wait');
		});
	});

	it('asks only for pull request runs on the head commit', async () => {
		const instance = service(() => [{ id: 7, status: 'completed', head_sha: SHA }], () => 'completed');
		await withFakeClock(async () => {
			assert.ok(Response.hasSucceeded(await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0)));
		});
		assert.equal(instance.listParams[0].head_sha, SHA);
		assert.equal(instance.listParams[0].event, 'pull_request');
	});

	// The first active run in the repo was taken, whatever started it.
	it('ignores runs for other commits', async () => {
		const instance = service(() => [{ id: 9, status: 'in_progress', head_sha: 'other' }], () => { throw Error('must not poll a run for another commit'); });
		await withFakeClock(async () => {
			assert.ok(Response.hasSucceeded(await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0)));
		});
	});

	it('does not wait without a head commit', async () => {
		const instance = service(() => { throw Error('must not list runs'); }, () => 'completed');
		assert.ok(Response.hasSucceeded(await instance._checkWorkflow('correlation', { repo: 'x' }, {}, 0)));
	});

	it('waits on every run for the commit and fails if any fails', async () => {
		const instance = new GitHubPullRequestSourceActionBuildService();
		instance._logger = logger();
		instance._config = { get: () => 'thzero' };
		instance._octokit = {
			request: async (route, params) => {
				if (!route.includes('runs/{run_id}'))
					return { status: 200, data: { workflow_runs: [{ id: 1, head_sha: SHA }, { id: 2, head_sha: SHA }] } };
				return { status: 200, data: { status: 'completed', conclusion: params.run_id === 2 ? 'failure' : 'success' } };
			}
		};
		await withFakeClock(async () => {
			const response = await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0);
			assert.ok(Response.hasFailed(response));
			assert.match(response.err.message, /'2'/);
		});
	});

	it('fails the build when the workflow fails', async () => {
		const instance = service(() => [{ id: 7, status: 'in_progress', head_sha: SHA }], () => 'completed', 'failure');
		await withFakeClock(async () => {
			const response = await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0);
			assert.ok(Response.hasFailed(response));
			assert.match(response.err.message, /did not succeed; it completed with 'failure'/);
		});
	});

	it('fails the build when the workflow is cancelled', async () => {
		const instance = service(() => [{ id: 7, status: 'in_progress', head_sha: SHA }], () => 'completed', 'cancelled');
		await withFakeClock(async () => {
			assert.ok(Response.hasFailed(await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0)));
		});
	});

	it('accepts a workflow that skipped its jobs', async () => {
		const instance = service(() => [{ id: 7, status: 'in_progress', head_sha: SHA }], () => 'completed', 'skipped');
		await withFakeClock(async () => {
			assert.ok(Response.hasSucceeded(await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0)));
		});
	});

	it('gives up on a workflow that never completes', async () => {
		const instance = service(() => [{ id: 7, status: 'in_progress', head_sha: SHA }], () => 'in_progress');
		await withFakeClock(async (clock) => {
			const start = clock();
			const response = await instance._checkWorkflow('correlation', { repo: 'x' }, { headSha: SHA }, 0);
			assert.ok(Response.hasFailed(response));
			assert.ok(instance.calls() < 100, `bounded poll count, got ${instance.calls()}`);
			assert.ok(clock() - start <= (1000 * 60 * 10) + (1000 * 15));
		});
	});
});

describe('npm publish', () => {
	// npm 11 stopped applying 'latest' implicitly when a higher version was
	// published before, which broke @thzero/library_id_nanoid (a stray 18.0.1
	// sits above its 0.19.x line) and would have broken @thzero/library_cli.
	it('names the latest tag explicitly', () => {
		const args = new PublishPackageNpmActionBuildService()._publishArgs;

		assert.deepEqual(args, [ 'publish', '.', '--access', 'public', '--tag', 'latest' ]);
		assert.equal(args[args.indexOf('--tag') + 1], 'latest');
	});
});

describe('npm publish outcomes', () => {
	function service(spawnResults, versionChecks) {
		const instance = new PublishPackageNpmActionBuildService();
		instance._logger = logger();
		instance._token = 'token';
		const spawns = [...spawnResults];
		const checks = [...versionChecks];
		instance._spawnNpm = async () => spawns.shift();
		instance._checkVersion = async () => ({ success: checks.shift() });
		return instance;
	}

	const repo = () => ({ repo: 'fixture', pathPublish: tempDir('npm-publish') });

	it('succeeds when npm publishes', async () => {
		const instance = service([{ code: 0, stdout: '', stderr: '' }], [ true ]);
		assert.ok(Response.hasSucceeded(await instance._process('correlation', {}, repo(), 0)));
	});

	it('skips a version that is already in the registry', async () => {
		const instance = service([], [ false ]);
		assert.ok(Response.hasSucceeded(await instance._process('correlation', {}, repo(), 0)));
	});

	it('accepts E403 when the version turns out to be published', async () => {
		const instance = service([{ code: 1, stdout: '', stderr: 'npm error code E403' }], [ true, false ]);
		assert.ok(Response.hasSucceeded(await instance._process('correlation', {}, repo(), 0)));
	});

	// E403 is also a bad token or missing rights, which used to pass as success.
	it('fails on E403 when the version is still not published', async () => {
		const instance = service([{ code: 1, stdout: '', stderr: 'npm error code E403' }], [ true, true ]);
		const response = await instance._process('correlation', {}, repo(), 0);
		assert.ok(Response.hasFailed(response));
		assert.match(response.err.message, /E403.*npm token/);
	});

	it('fails on any other npm error', async () => {
		const instance = service([{ code: 1, stdout: '', stderr: 'npm error code E500' }], [ true ]);
		assert.ok(Response.hasFailed(await instance._process('correlation', {}, repo(), 0)));
	});

	// npm got an environment holding only NPM_TOKEN, so it could not find node.
	it('runs npm with the full environment plus the token', () => {
		const instance = new PublishPackageNpmActionBuildService();
		instance._token = 'secret';
		const env = instance._npmEnv({ token: true });
		assert.equal(env.NPM_TOKEN, 'secret');
		assert.equal(env.PATH ?? env.Path, process.env.PATH ?? process.env.Path);
	});

	it('passes the token only to the publish call', async () => {
		const instance = new PublishPackageNpmActionBuildService();
		instance._logger = logger();
		instance._token = 'token';
		instance._checkVersion = async () => ({ success: true });
		const calls = [];
		instance._spawnNpm = async (args, cwd, options) => {
			calls.push({ args, options });
			return { code: 0, stdout: '', stderr: '' };
		};
		assert.ok(Response.hasSucceeded(await instance._process('correlation', {}, repo(), 0)));
		assert.equal(calls.length, 1);
		assert.equal(calls[0].args[0], 'publish');
		assert.equal(calls[0].options?.token, true);
	});
});

describe('npm dependency install', () => {
	function service(result) {
		const instance = new NpmFetchDependencyPublishActionBuildService();
		instance._logger = logger();
		instance._spawnNpm = async () => result;
		return instance;
	}

	it('succeeds when npm install succeeds', async () => {
		const response = await service({ code: 0, stdout: '', stderr: '' })._process('correlation', {}, { repo: 'fixture', pathPublish: '.' }, 0);
		assert.ok(Response.hasSucceeded(response));
	});

	it('installs without dependency scripts and without the token', async () => {
		const instance = new NpmFetchDependencyPublishActionBuildService();
		instance._logger = logger();
		const calls = [];
		instance._spawnNpm = async (args, cwd, options) => {
			calls.push({ args, options });
			return { code: 0, stdout: '', stderr: '' };
		};
		assert.ok(Response.hasSucceeded(await instance._process('correlation', {}, { repo: 'fixture', pathPublish: '.' }, 0)));
		assert.deepEqual(calls[0].args, [ 'install', '--omit=dev', '--ignore-scripts' ]);
		assert.ok(!calls[0].options?.token);
	});

	it('removes credentials from the environment npm install gets', () => {
		const saved = {};
		const secrets = { NPM_TOKEN: 'npm_secret', GITHUB_TOKEN: 'ghp_secret', GH_TOKEN: 'gh_secret', NODE_AUTH_TOKEN: 'node_secret' };
		for (const [ name, value ] of Object.entries(secrets)) {
			saved[name] = process.env[name];
			process.env[name] = value;
		}
		try {
			const instance = new NpmFetchDependencyPublishActionBuildService();
			instance._token = 'token';
			const env = instance._npmEnv();
			for (const name of Object.keys(secrets))
				assert.equal(env[name], undefined, name);
			assert.equal(env.PATH ?? env.Path, process.env.PATH ?? process.env.Path);

			const publishEnv = instance._npmEnv({ token: true });
			assert.equal(publishEnv.NPM_TOKEN, 'token');
			assert.equal(publishEnv.GITHUB_TOKEN, undefined);
		}
		finally {
			for (const [ name, value ] of Object.entries(saved)) {
				if (value === undefined)
					delete process.env[name];
				else
					process.env[name] = value;
			}
		}
	});

	it('runs npm install without an npm token configured', async () => {
		const instance = new NpmFetchDependencyPublishActionBuildService();
		assert.equal(instance._npmEnv().NPM_TOKEN, undefined);
	});

	// An E403 from npm install was reported as 'version already exists'.
	it('fails on E403 instead of treating it as already published', async () => {
		const response = await service({ code: 1, stdout: '', stderr: 'npm error code E403' })._process('correlation', {}, { repo: 'fixture', pathPublish: '.' }, 0);
		assert.ok(Response.hasFailed(response));
	});
});
