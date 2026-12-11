import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import minimist from 'minimist';

import LibraryCommonUtility from '@thzero/library_common/utility/index.js';

class Cli {
	run() {
		const args = minimist(process.argv.slice(2));
		this._determineCommand(args);
		return this._processCommand(args);
	}

	get args() {
		return this._args;
	}

	get cmd() {
		return this._cmd;
	}

	_determineCommand(args) {
		this._cmd = 'build';

		if (args.version || args.v)
			this._cmd = 'version';

		if (args.help || args.h)
			this._cmd = 'help';
	}

	_menu() {
		const menus = {
			default: `
library-cli-build <options>

	--help, --h :: help

	--version, --v :: cli version

	--branch, --r <branch> :: name of a branch to be cloned, defaults to 'dev'
	--build, --b <build label> :: name of the build to be processed :: required
	--detailedExitCode, --dec :: on a dependency check, exit with 2, 3, or 4 by how risky the available upgrades are instead of 0 ::
	--dryRun, --dr :: process the build without committing, merging, or publishing anything ::
	--label, --l <label> ::
	--source, --src <path> :: path to the source directory to copy from ::
	--major, --vma <version> :: package major version to use, 0 or more ::
	--majorIncrement, --mai :: increment the package major version, resetting the minor and patch versions to 0 ::
	--minor, --vmi <version> :: package minor version to use, 0 or more; left unchanged when omitted ::
	--minorIncrement, --mi :: increment the package minor version, resetting the patch version to 0 ::
	--filter, --fi <patterns> :: comma separated repo name patterns limiting the build to matching repos, '*' matches any sequence ::
	--parallel, --par [count] :: run repos marked 'wait': false alongside their siblings, defaults to 4 at a time ::
	--pi :: increment the package patch version, defaults to true, use --no-pi to disable ::
	--type, --t <build type tag> :: name of the build type used in processing ::
	--year, --y <year> :: year to replace licensing copyright with, should be within +/-1 of current ::
	--working, --w :: working path`,
		};

		return menus;
	}

	_processCommand(args) {
		switch (this._cmd) {
			case 'build':
				this._args = {
					dependencyCheck: true
				};

				if (LibraryCommonUtility.isNotNull(args.branch) || LibraryCommonUtility.isNotNull(args.r))
					this._args.branch = args.branch || args.r;

				if (LibraryCommonUtility.isNotNull(args.build) || LibraryCommonUtility.isNotNull(args.b))
					this._args.build = args.build || args.b;

				if (LibraryCommonUtility.isNotNull(args.type) || LibraryCommonUtility.isNotNull(args.t))
					this._args.buildType = args.type || args.t;

				if (LibraryCommonUtility.isNotNull(args.working) || LibraryCommonUtility.isNotNull(args.w))
					this._args.working = args.working || args.w;

				if (LibraryCommonUtility.isNotNull(args.source) || LibraryCommonUtility.isNotNull(args.src))
					this._args.source = args.source || args.src;

				if (LibraryCommonUtility.isNotNull(args.label) || LibraryCommonUtility.isNotNull(args.l))
					this._args.label = args.label || args.l;

				// ?? rather than ||, so an explicit 0 is kept; 0.x versions are common
				if (LibraryCommonUtility.isNotNull(args.major) || LibraryCommonUtility.isNotNull(args.vma)) {
					const major = this._versionSegment(args.major ?? args.vma, 'major');
					if (major === false)
						return false;
					this._args.major = major;
				}

				if (LibraryCommonUtility.isNotNull(args.minor) || LibraryCommonUtility.isNotNull(args.vmi)) {
					const minor = this._versionSegment(args.minor ?? args.vmi, 'minor');
					if (minor === false)
						return false;
					this._args.minor = minor;
				}

				if (args.majorIncrement === true || args.mai === true)
					this._args.majorIncrement = true;

				if (args.minorIncrement === true || args.mi === true)
					this._args.minorIncrement = true;

				if (this._args.majorIncrement && this._args.minorIncrement) {
					console.log('See --help, --majorIncrement and --minorIncrement cannot be combined.');
					return false;
				}

				if ((this._args.majorIncrement || this._args.minorIncrement) && (LibraryCommonUtility.isNotNull(this._args.major) || LibraryCommonUtility.isNotNull(this._args.minor))) {
					console.log('See --help, --majorIncrement and --minorIncrement cannot be combined with --major or --minor.');
					return false;
				}

				this._args.dryRun = args.dryRun === true || args.dr === true;

				this._args.detailedExitCode = args.detailedExitCode === true || args.dec === true;

				if (LibraryCommonUtility.isNotNull(args.filter) || LibraryCommonUtility.isNotNull(args.fi)) {
					let filter = args.filter || args.fi;
					if (filter === true) {
						console.log('See --help, filter requires one or more comma separated repo name patterns.');
						return false;
					}

					if (Array.isArray(filter))
						filter = filter.join(',');

					this._args.filter = String(filter).split(',').map(l => l.trim()).filter(l => l.length > 0);
					if (this._args.filter.length === 0) {
						console.log('See --help, filter must be one or more comma separated repo name patterns.');
						return false;
					}
				}

				if (LibraryCommonUtility.isNotNull(args.parallel) || LibraryCommonUtility.isNotNull(args.par)) {
					let parallel = args.parallel || args.par;
					if (parallel === true)
						parallel = 4;

					this._args.parallel = parseInt(parallel);
					if (Number.isNaN(this._args.parallel) || (this._args.parallel < 1)) {
						console.log('See --help, parallel must be a number greater than 0.');
						return false;
					}
				}

				this._args.pi = args.pi !== false;

				if (LibraryCommonUtility.isNotNull(args.year) || LibraryCommonUtility.isNotNull(args.y)) {
					this._args.year = args.year || args.y;
					if (!String.isNullOrEmpty(this._args.year)) {
						this._args.year = parseInt(this._args.year);
						if (Number.isNaN(this._args.year)) {
							console.log('See --help, year must be a number.');
							return false;
						}
						
						const year = new Date().getFullYear();
						if (this._args.year < year - 1 || this._args.year > year + 1) {
							console.log(`See --help, year must be a number between ${year - 1} and ${year + 1}.`);
							return false;
						}
					}
				}

				// console.log(this._args);
				if (String.isNullOrEmpty(this._args.build)) {
					console.log('No --build specified, see --help.');
					return false;
				}

				return true;

			case 'help':
				console.log(this._menu().default);
				return  false;

			case 'version':
				console.log(this._version());
				return  false;
		}

		console.error(`"${this._cmd}" is not a valid command!`);
		return false;
	}

	// A whole number of 0 or more, or false after printing why not.
	_versionSegment(value, name) {
		if (value === true) {
			console.log(`See --help, ${name} requires a value.`);
			return false;
		}

		if (String.isNullOrEmpty(String(value ?? '')))
			return undefined;

		const number = Number(value);
		if (Number.isNaN(number)) {
			console.log(`See --help, ${name} must be a number.`);
			return false;
		}

		if (!Number.isInteger(number) || (number < 0)) {
			console.log(`See --help, ${name} must be a whole number of 0 or more.`);
			return false;
		}

		return number;
	}

	// This package's own package.json, one folder up from boot/, so the
	// version is right whatever folder the cli is run from.
	static get packagePath() {
		return path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
	}

	_version() {
		const filePath = Cli.packagePath;
		const file = fs.readFileSync(filePath, 'utf8');
		if (String.isNullOrEmpty(file))
			throw Error(`Invalid package.json file for versioning; expected at '${filePath}'.`);

		const packageObj = JSON.parse(file);
		if (!packageObj)
			throw Error('Invalid package.json file for versioning.');

		return `
library-cli-build version '${packageObj.version}'`;
	}
}

export default Cli;
