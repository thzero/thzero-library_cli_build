import fs from 'fs';

import LibraryCommonUtility from '@thzero/library_common/utility/index.js';

import ActionBuildService from './index.js';

class VersionActionBuildService extends ActionBuildService {
	constructor() {
		super();
	}

	async _process(correlationId, buildLog, repo, offset) {
		const args = buildLog.args ? buildLog.args : {};

		let packageJson = await fs.promises.readFile(repo.pathPackage);
		packageJson = JSON.parse(packageJson);

		// The version_* fields win when present; a package without them falls
		// back to its version string, so it is bumped rather than reset to 0.0.x.
		const parsed = this._parseVersion(packageJson.version);
		let major = this._segment(packageJson.version_major, parsed[0]);
		let minor = this._segment(packageJson.version_minor, parsed[1]);
		let patch = this._segment(packageJson.version_patch, parsed[2]);
		if ([ major, minor, patch ].some(l => !Number.isInteger(l) || (l < 0)))
			return this._error('VersionActionBuildService', '_process', `Invalid version in '${repo.pathPackage}'.`, null, null, null, correlationId);
		const previous = `${major}.${minor}.${patch}`;

		let pi = args.pi === true;

		if (args.majorIncrement === true) {
			major = major + 1;
			minor = 0;
			patch = 0;
			pi = false;
		}
		else if (args.minorIncrement === true) {
			minor = minor + 1;
			patch = 0;
			pi = false;
		}
		else {
			if (LibraryCommonUtility.isNotNull(args.major)) {
				major = Number(args.major);
				pi = false;
			}
			if (LibraryCommonUtility.isNotNull(args.minor)) {
				minor = Number(args.minor);
				pi = false;
			}
		}

		if (pi)
			patch = patch + 1;

		const version = `${major}.${minor}.${patch}`;
		const date = this._date();

		packageJson.version = version;
		packageJson.version_major = major;
		packageJson.version_minor = minor;
		packageJson.version_patch = patch;
		packageJson.version_date = date;

		try {
			await fs.promises.writeFile(repo.pathPackage, JSON.stringify(packageJson, null, 2));
		}
		catch (err) {
			return this._error('VersionActionBuildService', '_process', null, err, null, null, correlationId);
		}

		const message = `Updated version from '${previous}' to '${version}', '${date}'.`;
		this._info(message, offset);

		repo.dirty = true;

		return this._successResponse({ success: true, message: message }, correlationId);
	}

	// [major, minor, patch] from a 'x.y.z' string, ignoring any prerelease or
	// build suffix; an empty array when there is no usable version.
	_parseVersion(version) {
		const match = /^\s*v?(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? ''));
		return match ? [ Number(match[1]), Number(match[2]), Number(match[3]) ] : [];
	}

	_segment(value, fallback) {
		if ((value === null) || (value === undefined) || (value === ''))
			return fallback ?? 0;
		return Number(value);
	}

	_date() {
		const now = new Date();
		return `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}/${now.getFullYear()}`;
	}

	get _prefix() {
		return '';
	}

	get _step() {
		return 'version';
	}
}

export default VersionActionBuildService;
