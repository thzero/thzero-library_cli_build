import { simpleGit } from 'simple-git';

import ActionBuildService from '../index.js';

class GitCloneSourceActionBuildService extends ActionBuildService {
	constructor() {
        super();
    }

	async _process(correlationId, buildLog, repo, offset) {
		const git = simpleGit({
			baseDir: repo.pathCwd
		});

		let repository = repo.repo_url;
		if (String.isNullOrEmpty(repository))
			return this._error('GitCloneSourceActionBuildService', '_process', `No repo_url in builds.json for '${repo.repo}', unable to clone.`, null, null, null, correlationId);
	
		const branch = this._branchHead(buildLog, repo);
		const options = ['--branch', branch];
		const statusResults = await git.clone(repository, repo.path, options);
		if (statusResults)
			this._info(`Cloned.`, offset);

		return this._successResponse(statusResults, correlationId);
	}

	get _prefix() {
		return 'git';
	}

	get _step() {
		return 'clone';
	}
}

export default GitCloneSourceActionBuildService;
