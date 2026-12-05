import ncu from 'npm-check-updates';

import NcuActionBuildService from './index.js';

class NcuDependencyUpdateActionBuildService extends NcuActionBuildService {
	constructor() {
		super();
	}

	async _process(correlationId, buildLog, repo, offset) {
		const options = {
			upgrade: true,
			jsonUpgraded: true,
			silent: false,
			packageFile: repo.pathPackage
		};

		if (repo.dependencyReject)
			options.reject = repo.dependencyReject;

		// ncu rewrites the package file, so the versions being updated from have
		// to be read before it runs
		const packageJs = this._readPackage(repo);

		let upgrades = await ncu(options);

		this._logger.debug('NcuDependencyUpdateActionBuildService', '_process', 'upgrades', upgrades, correlationId);
		const upgraded = (upgrades ? (Object.entries(upgrades).length > 0) : false);
		this._logger.debug('NcuDependencyUpdateActionBuildService', '_process', 'upgraded', upgraded, correlationId);

		if (upgraded) {
			this._info(`NPM changes detected.`, offset + 1);
			this._info(JSON.stringify(upgrades), offset + 1);
			if (String.isNullOrEmpty(repo.label))
				repo.label = 'npm changes';
			repo.dirty = true;

			this._mapCurrentVersions(upgrades, packageJs);
		}
		else
			this._info(`No NPM changes detected.`, offset + 1);

		await this._processPlugins(correlationId, buildLog, repo, upgrades);

		return this._successResponse(upgraded, correlationId);
	}

	get _step() {
		return 'dependency-update';
	}
}

export default NcuDependencyUpdateActionBuildService;
