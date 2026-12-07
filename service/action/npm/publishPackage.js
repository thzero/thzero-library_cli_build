import path from 'path';
import fs from 'fs/promises';

import NpmActionBuildService from './index.js';

class PublishPackageNpmActionBuildService extends NpmActionBuildService {
	constructor() {
		super();
	}

	async _process(correlationId, buildLog, repo, offset) {
		try {
			this._info(`npm publishing request...`, offset);

			const response = await this._checkVersion(correlationId, repo, repo.pathPublish, offset);
			if (!response || !response.success) {
				this._info(`...npm publishing request skipped; version already exists.`, offset);
				return { success: true };
			}

			const content = '//registry.npmjs.org/:_authToken=${NPM_TOKEN}';
			await fs.writeFile(path.join(repo.pathPublish, '.npmrc'), content);

			const result = await this._spawnNpm(this._publishArgs, repo.pathPublish, { token: true });
			if (result.code === 0) {
				this._info(`...npm publishing request completed.`, offset);
				return { success: true };
			}

			// E403 is what npm returns for publishing over an existing version,
			// which can happen when the repo's own workflow published it after the
			// check above. It is also what a bad token or missing rights returns,
			// so ask the registry again instead of trusting the code.
			if (result.stderr.includes('E403')) {
				const recheck = await this._checkVersion(correlationId, repo, repo.pathPublish, offset);
				if (recheck && !recheck.success) {
					this._info(`...npm publishing request skipped; version was published by another process.`, offset);
					return { success: true };
				}

				throw this._npmError(`NPM refused the publish (E403) and the version is not in the registry; check the npm token and its publish rights.`, result);
			}

			throw this._npmError(`NPM process exited with code ${result.code}.`, result);
		}
		catch (err) {
			this._info(`...npm publishing request failed.`, offset);
			return this._error('PublishPackageNpmActionBuildService', '_process', null, err, null, null, correlationId);
		}
	}

	get _prefix() {
		return 'npm';
	}

	// The tag is named explicitly because npm refuses to apply 'latest'
	// implicitly when a higher version was published before, which is the case
	// for any package carrying a stray version above its release line.
	get _publishArgs() {
		return [ 'publish', '.', '--access', 'public', '--tag', 'latest' ];
	}

	get _step() {
		return 'npm-publish';
	}
}

export default PublishPackageNpmActionBuildService;
