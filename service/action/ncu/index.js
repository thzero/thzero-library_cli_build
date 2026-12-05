import fs from 'fs';

import ActionBuildService from '../index.js';

// Shared by the ncu check and update actions.
class NcuActionBuildService extends ActionBuildService {
	// Hands the upgrades to every plugin listening on this action's step.
	async _processPlugins(correlationId, buildLog, repo, upgrades) {
		const plugins = this._getPluginsByStep(correlationId, buildLog);
		if (!plugins)
			return;

		for (const plugin of plugins)
			await plugin.process(correlationId, repo, upgrades);
	}

	// ncu reports upgrades from every dependency section, so the current version
	// has to be looked up in all of them - reading only 'dependencies' left every
	// dev, peer and optional dependency without a current version, which the
	// accumulate plugin then reported as 'none'.
	_mapCurrentVersions(upgrades, packageJs) {
		const sections = [ 'dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies' ];
		let current;
		for (const [key, value] of Object.entries(upgrades)) {
			current = null;
			for (const section of sections) {
				if (packageJs[section] && packageJs[section][key]) {
					current = packageJs[section][key];
					break;
				}
			}
			upgrades[key] = String.isNullOrEmpty(current) ? { upgrade: value } : { current: current, upgrade: value };
		}
		return upgrades;
	}

	_readPackage(repo) {
		return JSON.parse(fs.readFileSync(repo.pathPackage, 'utf8'));
	}

	get _prefix() {
		return 'ncu';
	}
}

export default NcuActionBuildService;
