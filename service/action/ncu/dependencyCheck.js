import path from 'path';

import ncu from 'npm-check-updates';

import NcuActionBuildService from './index.js';

class NcuDependencyCheckActionBuildService extends NcuActionBuildService {
	constructor() {
		super();
	}

	async _process(correlationId, buildLog, repo, offset) {
		const options = {
			upgrade: false,
			jsonUpgraded: false,
			silent: false,
			packageFile: repo.pathPackage,
			// The libraries share most of their dependencies, so a check run looks
			// each one up once instead of once per repo. Only the check caches: an
			// update build publishes libraries partway through, and a cached
			// lookup would hand the repos after them the version from before.
			cache: true,
			cacheFile: path.join(buildLog.pathCwd, '.ncu-cache.json'),
			cacheExpiration: 30
		};

		if (repo.dependencyReject)
			options.reject = repo.dependencyReject;

		let upgrades = await ncu(options);

		this._logger.debug('NcuDependencyCheckActionBuildService', '_process', 'upgrades', upgrades, correlationId);
		const upgraded = (upgrades ? (Object.entries(upgrades).length > 0) : false);
		this._logger.debug('NcuDependencyCheckActionBuildService', '_process', 'upgraded', upgraded, correlationId);

		if (upgraded) {
			this._info(`NPM changes detected.`, offset + 1);
			this._info(JSON.stringify(upgrades, null, 2), offset + 1);
			if (String.isNullOrEmpty(repo.label))
				repo.label = 'npm changes';
			// repo.dirty = true;

			this._mapCurrentVersions(upgrades, this._readPackage(repo));
		}
		else
			this._info(`No NPM changes detected.`, offset + 1);

		await this._processPlugins(correlationId, buildLog, repo, upgrades);

		return this._successResponse(upgraded, correlationId);
	}

	get _step() {
		return 'dependency-check';
	}
}

export default NcuDependencyCheckActionBuildService;
