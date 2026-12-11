import DependencyCheckAccumulatePluginBuildService from './dependencyCheckAccumulate.js';

// The same report as the dependency check, over the updates the
// dependency-update action applied rather than the ones available.
class DependencyUpdateAccumulatePluginBuildService extends DependencyCheckAccumulatePluginBuildService {
	static TAG = 'dependencyUpdateAccumulate';

	get tag() {
		return DependencyUpdateAccumulatePluginBuildService.TAG;
	}

	get _detailedExitCode() {
		return false;
	}

	get _text() {
		return {
			title: 'Dependency Update Results',
			totalUpgrades: 'Total Updated',
			noUpgrades: '_No updates applied._',
			red: 'Major updates were applied and may break the API, review each repo.',
			yellow: 'Only 0.x updates were applied, where any change may break.',
			green: 'Every update applied is a backwards-compatible patch or minor update.',
			none: 'Nothing was updated.'
		};
	}

	_initializeActions() {
		this._initializeAction('dependency-update');
	}
}

export default DependencyUpdateAccumulatePluginBuildService;
