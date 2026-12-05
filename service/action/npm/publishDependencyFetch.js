import NpmActionBuildService from './index.js';

class NpmFetchDependencyPublishActionBuildService extends NpmActionBuildService {
	constructor() {
		super();
	}

	async _process(correlationId, buildLog, repo, offset) {
		try {
			this._info(`npm install request...`, offset);

			const result = await this._spawnNpm([ 'install', '--omit=dev' ], repo.pathPublish);
			if (result.code !== 0)
				throw this._npmError(`NPM install exited with code ${result.code}.`, result);

			this._info(`...npm install request completed.`, offset);
			return { success: true };
		}
		catch (err) {
			this._info(`...npm install request failed.`, offset);
			return this._error('NpmFetchDependencyPublishActionBuildService', '_process', null, err, null, null, correlationId);
		}
	}

	get _prefix() {
		return 'npm';
	}

	get _step() {
		return 'fetch-dependency-publish';
	}
}

export default NpmFetchDependencyPublishActionBuildService;
