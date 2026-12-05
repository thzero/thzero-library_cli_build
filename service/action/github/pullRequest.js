import GitHubSourceActionBuildService from './index.js';

class GitHubPullRequestSourceActionBuildService extends GitHubSourceActionBuildService {
	constructor() {
		super();
	}

	async _process(correlationId, buildLog, repo, offset) {
		const status = {
			commited: false,
			merged: false,
			pullNumber: null,
			headSha: null,
			mergeSha: null,
			completed: false,
			head: this._branchHead(buildLog, repo),
			base: this._branchBase(repo)
		};

		if (this._isDryRun(buildLog)) {
			const tests = repo.wait ? ', wait for its tests to pass,' : '';
			this._infoDryRun(`would create a github pull request from '${status.head}' to '${status.base}' for '${repo.repo}' titled '${repo.label}'${tests} and merge it.`, offset);
			return this._successResponse(status, correlationId);
		}

		const response = await this._pullRequest(correlationId, repo, status, offset);
		if (!response.success)
			return response;

		status.completed = status.merged;
		return this._successResponse(status, correlationId);
	}

	// Waits for the workflow runs the pull request started, its tests, and fails
	// when any of them does not pass, so a broken repo is never merged or
	// published. The runs are matched on the pull request's head commit, so a
	// run for anything else in the repo is never mistaken for them.
	async _checkWorkflow(correlationId, repoI, status, offset) {
		try {
			this._enforceNotNull('GitHubPullRequestSourceActionBuildService', '_checkWorkflow', status, 'status', correlationId);

			this._info(`check pull request workflows for completion...`, offset);

			if (String.isNullOrEmpty(status.headSha)) {
				this._info(`No head commit for the pull request; not waiting.`, offset);
				return this._successResponse(status, correlationId);
			}

			const owner = this._config.get('owner');
			const repo = repoI.repo;

			// A run is queued asynchronously after the pull request opens, so
			// asking straight away can find nothing. Give it a window to appear
			// before deciding there is nothing to wait for.
			const runIds = await this._findWorkflowRuns(correlationId, owner, repo, status.headSha, offset);
			if (runIds.length === 0) {
				this._info(`No workflow started within ${this._workflowDiscoverTimeout / 1000} seconds; not waiting.`, offset);
				return this._successResponse(status, correlationId);
			}

			this._logger.debug('GitHubPullRequestSourceActionBuildService', '_checkWorkflow', 'runIds', runIds, correlationId);

			const pollExpires = Date.now() + this._workflowPollTimeout;
			for (const run_id of runIds)
				await this._waitForRun(owner, repo, run_id, pollExpires, offset);

			return this._successResponse(status, correlationId);
		}
		catch (err) {
			return this._error('GitHubPullRequestSourceActionBuildService', '_checkWorkflow', null, err, null, null, correlationId);
		}
		finally {
			this._info(`...checking pull request workflows completed.`, offset);
		}
	}

	async _waitForRun(owner, repo, run_id, pollExpires, offset) {
		while (true) {
			const response = await this._request('GET /repos/{owner}/{repo}/actions/runs/{run_id}', {
				owner,
				repo,
				run_id
			});
			if (!response || (response.status !== 200))
				throw Error(`Error trying to check workflow '${run_id}'.`);

			if (response.data.status === 'completed') {
				const conclusion = response.data.conclusion;
				this._info(`Workflow '${run_id}' completed with '${conclusion}'.`, offset);
				if (!this._workflowConclusionsPassing.includes(conclusion))
					throw Error(`Workflow '${run_id}' for '${repo}' did not succeed; it completed with '${conclusion}'.`);
				return;
			}

			if (Date.now() >= pollExpires)
				throw Error(`Timed out after ${this._workflowPollTimeout / 1000} seconds waiting for workflow '${run_id}' to complete.`);

			await new Promise(resolve => setTimeout(resolve, this._workflowPollInterval));
		}
	}

	// 'skipped' and 'neutral' mean the workflow chose not to do anything, not
	// that it broke; failure, cancelled, timed_out, action_required and stale
	// all fail the build.
	get _workflowConclusionsPassing() {
		return [ 'success', 'neutral', 'skipped' ];
	}

	get _workflowPollInterval() {
		return 1000 * 15;
	}

	get _workflowDiscoverTimeout() {
		return 1000 * 60;
	}

	get _workflowPollTimeout() {
		return 1000 * 60 * 10;
	}

	// Every pull request run for the head commit, finished or not: a fast test
	// run can be done before the first look.
	async _findWorkflowRuns(correlationId, owner, repo, headSha, offset) {
		const expires = Date.now() + this._workflowDiscoverTimeout;

		while (true) {
			const response = await this._request('GET /repos/{owner}/{repo}/actions/runs', {
				owner,
				repo,
				head_sha: headSha,
				event: 'pull_request',
				per_page: 20
			});
			if (!response || (response.status !== 200))
				throw Error(`Error trying to list workflows for '${repo}'.`);

			const runs = (response.data.workflow_runs ? response.data.workflow_runs : [])
				.filter(l => l.head_sha === headSha);
			if (runs.length > 0)
				return runs.map(l => l.id);

			if (Date.now() >= expires)
				return [];

			this._info(`Waiting for a workflow to start...`, offset);
			await new Promise(resolve => setTimeout(resolve, this._workflowPollInterval));
		}
	}

	async _pullRequest(correlationId, repoI, status, offset) {
		try {
			this._enforceNotNull('GitHubPullRequestSourceActionBuildService', '_pullRequest', status, 'status', correlationId);

			this._info(`creating github pull request...`, offset);

			const responseCreate = await this._pullRequestCreate(correlationId, repoI, status, offset + 1);
			if (!responseCreate.success)
				return responseCreate;

			if (!status.commited)
				return this._successResponse(status, correlationId);

			// the tests gate the merge, so nothing is merged or published on red
			if (repoI.wait) {
				const responseCheck = await this._checkWorkflow(correlationId, repoI, status, offset + 1);
				if (!responseCheck.success) {
					this._info(`Pull request #'${status.pullNumber}' left open; its workflows did not pass.`, offset + 1);
					return responseCheck;
				}
			}

			const responseMerge = await this._pullRequestMerge(correlationId, repoI, status, offset + 1);
			if (!responseMerge.success)
				return responseMerge;

			return this._successResponse(status, correlationId);
		}
		catch (err) {
			return this._error('GitHubPullRequestSourceActionBuildService', '_pullRequest', null, err, null, null, correlationId);
		}
		finally {
			this._info(`...creating github pull request completed.`, offset);
		}
	}

	async _pullRequestCreate(correlationId, repoI, status, offset) {
		try {
			this._enforceNotNull('GitHubPullRequestSourceActionBuildService', '_pullRequestCreate', status, 'status', correlationId);

			this._info(`creating github pull request...#`, offset);

			if (repoI.pullNumber) {
				this._info(`...creating github pull request #'${repoI.pullNumber}' completed.`, offset);
				this._logger.debug('GitHubPullRequestSourceActionBuildService', '_pullRequest', 'pullNumber', repoI.pullNumber, correlationId);
				return this._successResponse(repoI.pullNumber, correlationId);
			}

			const config = {
				owner: this._config.get('owner'),
				repo: repoI.repo,
				title: repoI.label,
				body: repoI.label,
				head: status.head || this._branchHead(),
				base: status.base || this._branchBase()
			};

			let response = await this._request(`POST /repos/{owner}/{repo}/pulls`, config);
			if (!response || (response.status !== 201))
				throw Error(`Error trying to create a pull request for '${repoI.repo}'.`);

			repoI.pullNumber = response.data.number;
			status.headSha = response.data.head ? response.data.head.sha : null;

			// TODO
			// if (!response.data.mergeable) {
			// 	this._info(`Pull request '${pull_number}' not mergeable.`);
			// 	return this._successResponse(response.mergeable, correlationId);
			// }

			this._logger.debug('GitHubPullRequestSourceActionBuildService', '_pullRequest', 'pullNumber', repoI.pullNumber, correlationId);

			this._info(`...creating github pull request #'${repoI.pullNumber}' completed.`, offset);

			status.pullNumber = repoI.pullNumber;
			status.commited = true;
			return this._successResponse(status, correlationId);
		}
		catch (err) {
			// GitHub answers 422 both when there is nothing to merge and when a
			// pull request for the same branches is already open; the second has
			// to be merged, not skipped.
			if (err.status === 422) {
				const message = this._errorText(err);
				if (/pull request already exists/i.test(message))
					return await this._pullRequestExisting(correlationId, repoI, status, offset);

				if (/no commits between/i.test(message)) {
					this._info(`...creating github pull request skipped - No commits.`, offset);
					return this._successResponse(status, correlationId);
				}
			}

			this._info(`...creating github pull request failed.`, offset);
			return this._error('GitHubPullRequestSourceActionBuildService', '_pullRequest', null, err, null, null, correlationId);
		}
	}

	// The open pull request from dev to master, adopted as if it had just been
	// created so the merge goes ahead.
	async _pullRequestExisting(correlationId, repoI, status, offset) {
		const owner = this._config.get('owner');
		const response = await this._request('GET /repos/{owner}/{repo}/pulls', {
			owner: owner,
			repo: repoI.repo,
			head: `${owner}:${status.head || this._branchHead()}`,
			base: status.base || this._branchBase(),
			state: 'open'
		});
		if (!response || (response.status !== 200))
			throw Error(`Error trying to find the open pull request for '${repoI.repo}'.`);

		const pull = Array.isArray(response.data) && (response.data.length > 0) ? response.data[0] : null;
		if (!pull)
			throw Error(`GitHub reported an open pull request for '${repoI.repo}', but none was found.`);

		repoI.pullNumber = pull.number;
		status.pullNumber = pull.number;
		status.headSha = pull.head ? pull.head.sha : null;
		status.commited = true;
		this._info(`...using the open github pull request #'${pull.number}'.`, offset);
		return this._successResponse(status, correlationId);
	}

	// Octokit puts GitHub's validation messages in the response body, which
	// err.message does not always repeat.
	_errorText(err) {
		const parts = [ err.message ];
		const data = err.response ? err.response.data : null;
		if (data) {
			parts.push(data.message);
			if (Array.isArray(data.errors))
				parts.push(...data.errors.map(l => (typeof l === 'string' ? l : l.message)));
		}
		return parts.filter(l => !String.isNullOrEmpty(l)).join(' ');
	}

	async _pullRequestMerge(correlationId, repoI, status, offset) {
		try {
			this._enforceNotEmpty('GitHubPullRequestSourceActionBuildService', '_pullRequestMerge', repoI.pullNumber, 'repoI.pullNumber', correlationId);
			this._enforceNotNull('GitHubPullRequestSourceActionBuildService', '_pullRequestMerge', status, 'status', correlationId);

			this._info(`merge github pull request '${repoI.pullNumber}...`, offset);

			const config = {
				owner: this._config.get('owner'),
				repo: repoI.repo,
				pull_number: repoI.pullNumber
			};

			const response = await this._request(`PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge`, config);
			if (!response || (response.status !== 200)) 
				throw Error(`Error trying to merge pull request '${repoI.pullNumber}'.`);

			status.merged = true;
			status.mergeSha = response.data ? response.data.sha : null;
			this._info(`...merge github pull request '${repoI.pullNumber}' completed.`, offset);
			return this._successResponse(status, correlationId);
		}
		catch (err) {
			this._info(`...merge github pull request '${repoI.pullNumber}' failed.`, offset);
			return this._error('GitHubPullRequestSourceActionBuildService', '_pullRequestMerge', null, err, null, null, correlationId);
		}
	}

	get _prefix() {
		return 'github';
	}

	get _step() {
		return 'pullrequest';
	}
}

export default GitHubPullRequestSourceActionBuildService;
