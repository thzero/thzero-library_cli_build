import { Octokit } from '@octokit/core';

import ActionBuildService from '../index.js';

class GitHubSourceActionBuildService extends ActionBuildService {
	constructor() {
		super();

		this._octokit = null;
	}

	// The client is made on first use rather than in init, so builds that never
	// touch GitHub, such as a dependency check or a dry run, need no token.
	_github() {
		if (this._octokit)
			return this._octokit;

		const tokens = this._getTokens(null);
		const token = tokens ? tokens.github : null;
		if (String.isNullOrEmpty(token))
			throw Error('No github token; set tokens.github in the config or the GITHUB_TOKEN environment variable.');

		this._octokit = new Octokit({ auth: token });
		return this._octokit;
	}

	_request(route, params) {
		return this._github().request(route, params);
	}
}

export default GitHubSourceActionBuildService;
