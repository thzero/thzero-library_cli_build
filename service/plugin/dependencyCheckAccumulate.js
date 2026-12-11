import PluginBuildService from './index.js';

import { colorizeDiff, dependencyGroups, groupHeading } from '../utility/version.js';

// the groups that can break a consumer, called out again in the summary
const BREAKING_GROUPS = [ 'major', 'majorVersionZero' ];

// how each group is marked in the markdown file
const MARKDOWN_GROUPS = {
	patch: { marker: '🟢', label: 'Patch' },
	minor: { marker: '🟡', label: 'Minor' },
	major: { marker: '🔴', label: 'Major' },
	majorVersionZero: { marker: '🟣', label: 'Major version zero' }
};

// Whether anything breaks: red for a major upgrade, yellow when only 0.x
// upgrades may break, green when nothing does. The alert is the markdown box
// the breaking upgrades are listed in. The exit code is what a
// --detailedExitCode check exits with when there are upgrades, so a scheduler
// can update on green and hold the rest for review.
const STATUSES = {
	red: { marker: '🔴', alert: 'CAUTION', exitCode: 4 },
	yellow: { marker: '🟡', alert: 'WARNING', exitCode: 3 },
	green: { marker: '🟢', exitCode: 2 }
};

// The console gets the colored text report; the file is the same report as
// markdown, with the breaking changes called out at the top.
class DependencyCheckAccumulatePluginBuildService extends PluginBuildService {
	static TAG = 'dependencyCheckAccumulate';

	constructor() {
		super();

		this._breaking = {};
		this._markdownRepos = [];
		this._total = 0;
		this._totals = {};
		this._totalUpgrades = 0;
		this._upgradeVersions = {};
	}

	get tag() {
		return DependencyCheckAccumulatePluginBuildService.TAG;
	}

	// The wording of the report, so a subclass can describe applied updates
	// instead of available ones.
	get _text() {
		return {
			title: 'Dependency Check Results',
			totalUpgrades: 'Total Upgrades',
			noUpgrades: '_No upgrades available._',
			red: 'Major upgrades may break the API, review each before updating.',
			yellow: 'Only 0.x upgrades, where any change may break.',
			green: 'Every upgrade is a backwards-compatible patch or minor update.',
			none: 'Everything is up to date.'
		};
	}

	async _completeAfter(correlationId, buildLog) {
		for (const step of this._steps) {
			this._total++;
			// only a repo that has something to upgrade counts, not just any that reported
			this._totalUpgrades += step.upgrades && Object.keys(step.upgrades).length > 0 ? 1 : 0;
		}

		this._outputConsole(correlationId, '------------------------');
		this._outputConsole(correlationId, `Total:          ${this._total}`);
		this._outputConsole(correlationId, `${this._text.totalUpgrades}: ${this._totalUpgrades}`);
		this._outputConsole(correlationId, '------------------------');

		this._outputConsole(correlationId, 'Total Dependency Counts');
		for (const property in this._totals)
			this._outputConsole(correlationId, `\t${property}: ${this._totals[property]}`);

		this._outputBreaking(correlationId);

		this._outputConsole(correlationId, '\n========================');

		this._outputMarkdown(correlationId);

		// Opt in only, like 'git diff --exit-code': lets a scheduler tell how
		// risky the available upgrades are apart from 'up to date' (0) and a
		// failed build (1, set by index.js), without a plain check reading as
		// a failure.
		if ((buildLog?.args?.detailedExitCode === true) && this._detailedExitCode && (this._totalUpgrades > 0))
			process.exitCode = this._status().exitCode;

		return this._success(correlationId);
	}

	// Whether --detailedExitCode applies; the update report turns it off since
	// applied updates are not something a scheduler acts on.
	get _detailedExitCode() {
		return true;
	}

	async _completeBefore(correlationId, buildLog) {
		this._breaking = {};
		this._markdownRepos = [];
		this._total = 0;
		this._totals = {};
		this._totalUpgrades = 0;
		this._upgradeVersions = {};

		this._outputConsole(correlationId, '\n========================');
		this._outputConsole(correlationId, this._text.title);
		this._outputConsole(correlationId, '------------------------');

		return this._success(correlationId);
	}

	async _completeItem(correlationId, buildLog, step) {
		const upgrades = step.upgrades;
		if (!upgrades)
			return this._success(correlationId);

		this._outputConsole(correlationId, `\tRepo: ${step.repo}`);
		this._outputConsole(correlationId, `\tRepo Url: ${step.repo_url}`);

		const markdown = [ `### ${this._markdownRepo(step)}` ];

		// grouped under ncu's own headings, patch then minor then major
		let current;
		let upgrade;
		const groups = dependencyGroups(upgrades);
		for (const group of groups) {
			this._outputConsole(correlationId, `\t\t${groupHeading(group.group)}`);

			for (const property of group.packages) {
				current = upgrades[property].current;
				upgrade = upgrades[property].upgrade;
				if (BREAKING_GROUPS.includes(group.group))
					this._trackBreaking(step.repo, property, group.group, current, upgrade);

				this._outputConsole(correlationId, `\t\t\t${property}: ${this._versionCurrent(current)} -> ${colorizeDiff(current, upgrade)} `);
				markdown.push(`- ${this._markdownGroup(group.group)}: ${property} \`${this._versionCurrent(current)}\` -> \`${upgrade}\``);
			}
		}

		if (groups.length === 0)
			markdown.push(this._text.noUpgrades);
		this._markdownRepos.push(markdown.join('\n'));

		// counted separately from the grouping, so the totals cannot lose an entry
		for (const property in upgrades) {
			if (!this._totals[property])
				this._totals[property] = 0;
			this._totals[property] = this._totals[property] + 1;

			// the versions being updated to, each listed once
			if (!this._upgradeVersions[property])
				this._upgradeVersions[property] = [];
			if (!this._upgradeVersions[property].includes(upgrades[property].upgrade))
				this._upgradeVersions[property].push(upgrades[property].upgrade);
		}
		return this._success(correlationId);
	}

	_initializeActions() {
		this._initializeAction('dependency-check');
	}

	_markdownGroup(group) {
		const heading = MARKDOWN_GROUPS[group];
		return heading ? `${heading.marker} **${heading.label}**` : `**${group}**`;
	}

	_markdownRepo(step) {
		return !String.isNullOrEmpty(step.repo_url) ? `[${step.repo}](${step.repo_url})` : step.repo;
	}

	// Every major (and 0.x) upgrade across all repos, grouped by package so a
	// breaking dependency shows once with each repo it touches underneath.
	_outputBreaking(correlationId) {
		const packages = Object.keys(this._breaking);

		const status = this._status();

		this._outputConsole(correlationId, '------------------------');
		this._outputConsole(correlationId, `${status.marker} ${status.title}`);
		this._outputConsole(correlationId, `\t${status.message}`);
		if (packages.length === 0)
			return;

		for (const group of BREAKING_GROUPS) {
			const grouped = packages.filter((property) => this._breaking[property].group === group);
			if (grouped.length === 0)
				continue;

			this._outputConsole(correlationId, `\t${groupHeading(group)}`);
			for (const property of grouped) {
				this._outputConsole(correlationId, `\t\t${property}`);
				for (const item of this._breaking[property].repos)
					this._outputConsole(correlationId, `\t\t\t${item.repo}: ${this._versionCurrent(item.current)} -> ${colorizeDiff(item.current, item.upgrade)} `);
			}
		}
	}

	_outputMarkdown(correlationId) {
		const lines = [ `# ${this._text.title}`, '' ];

		// whether anything breaks leads as its own heading, with the breaking
		// upgrades listed in a box colored to match when there are any
		const packages = Object.keys(this._breaking);
		const status = this._status();
		lines.push(`## ${status.marker} ${status.title}`);
		lines.push('');
		if (packages.length === 0)
			lines.push(status.message);
		else {
			lines.push(`> [!${status.alert}]`);
			lines.push(`> ${status.message}`);
			lines.push('>');
			for (const group of BREAKING_GROUPS) {
				for (const property of packages.filter((property) => this._breaking[property].group === group)) {
					lines.push(`> - ${this._markdownGroup(group)}: **${property}**`);
					for (const item of this._breaking[property].repos)
						lines.push(`>   - ${item.repo}: \`${this._versionCurrent(item.current)}\` -> \`${item.upgrade}\``);
				}
			}
		}
		lines.push('');

		lines.push('## Repos');
		lines.push('');
		for (const repo of this._markdownRepos) {
			lines.push(repo);
			lines.push('');
		}

		lines.push('## Totals');
		lines.push('');
		lines.push(`- **Total:** ${this._total}`);
		lines.push(`- **${this._text.totalUpgrades}:** ${this._totalUpgrades}`);
		lines.push('');

		const dependencies = Object.keys(this._totals);
		if (dependencies.length > 0) {
			lines.push('| Dependency | Version | Repos |');
			lines.push('| --- | --- | ---: |');
			for (const property of dependencies)
				lines.push(`| ${property} | ${this._upgradeVersions[property].map((version) => `\`${version}\``).join(', ')} | ${this._totals[property]} |`);
			lines.push('');
		}

		for (const line of lines)
			this._outputFile(correlationId, line);
	}

	async _process(correlationId, repo, step, data) {
		step.upgrades = data;
		return this._success(correlationId);
	}

	// The overall status for the run, with the title and message to show for it.
	_status() {
		const packages = Object.keys(this._breaking);
		if (packages.some((property) => this._breaking[property].group === 'major'))
			return { ...STATUSES.red, title: `Breaking Changes: ${packages.length}`, message: this._text.red };

		if (packages.length > 0)
			return { ...STATUSES.yellow, title: `Breaking Changes: Possible (${packages.length})`, message: this._text.yellow };

		return {
			...STATUSES.green,
			title: 'Breaking Changes: None',
			message: Object.keys(this._totals).length > 0 ? this._text.green : this._text.none
		};
	}

	// A package that is major in one repo and 0.x in another is filed under
	// major, the stronger of the two warnings.
	_trackBreaking(repo, property, group, current, upgrade) {
		if (!this._breaking[property])
			this._breaking[property] = { group: group, repos: [] };
		else if (group === 'major')
			this._breaking[property].group = group;
		this._breaking[property].repos.push({ repo: repo, current: current, upgrade: upgrade });
	}

	_versionCurrent(current) {
		return !String.isNullOrEmpty(current) ? current : 'none';
	}
}

export default DependencyCheckAccumulatePluginBuildService;
