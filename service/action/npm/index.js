import path from 'path';
import fs from 'fs/promises';

import { spawn } from 'cross-spawn';

import ActionBuildService from '../index.js';

class NpmActionBuildService extends ActionBuildService {
	constructor() {
		super();
	}

	static SecretEnv = [ 'GH_TOKEN', 'GITHUB_TOKEN', 'NODE_AUTH_TOKEN', 'NPM_TOKEN' ];

	// Read on first use rather than in init, so builds that never run npm, such
	// as a dependency check or a dry run, need no token.
	_npmToken() {
		if (!String.isNullOrEmpty(this._token))
			return this._token;

		const tokens = this._getTokens(null);
		const token = tokens ? tokens.npm : null;
		if (String.isNullOrEmpty(token))
			throw Error('No npm token; set tokens.npm in the config or the NPM_TOKEN environment variable.');

		this._token = token;
		return this._token;
	}

	async _checkVersion(correlationId, repo, repPath, offset) {
		const version = await this._getVersion(correlationId, repo, repPath, offset);

		let name = repo.repo;
		if (!String.isNullOrEmpty(repo.scope))
			name = `${repo.scope}/${name}`;

		// The single version document is a couple of KB and answers the question
		// with its status code; the full packument is hundreds of KB.
		const endpoint = `https://registry.npmjs.org/${name}/${version}`;
		const res = await fetch(endpoint, { signal: AbortSignal.timeout(this._registryTimeout) });
		if (!res)
			throw Error (`'${repo.repo}' issue accessing the npm registry.`);

		if (res.status === 200)
			return { success: false };

		if (res.status === 404) {
			this._info(`'${name}@${version}' not found in the npm registry.`, offset);
			return { success: true };
		}

		throw Error (`'${repo.repo}' issue accessing the npm registry; status ${res.status}.`);
	}

	get _registryTimeout() {
		return 1000 * 30;
	}

	// npm is a node script that also needs the user's home, temp and config
	// folders, so it gets the whole environment, not an environment holding
	// only the token. Credentials are removed from it, and NPM_TOKEN is added
	// back only for the call that publishes.
	_npmEnv(options) {
		const env = { ...process.env };
		for (const name of Object.keys(env)) {
			if (NpmActionBuildService.SecretEnv.includes(name.toUpperCase()))
				delete env[name];
		}

		if (options?.token)
			env.NPM_TOKEN = this._npmToken();
		return env;
	}

	// Runs npm and resolves with { code, stdout, stderr } whatever the exit
	// code; it rejects only when npm could not be started at all.
	_spawnNpm(args, cwd, options) {
		return new Promise((resolve, reject) => {
			const child = spawn('npm', args, {
				cwd: cwd,
				env: this._npmEnv(options)
			});

			let stderr = '';
			let stdout = '';
			child.stdout.setEncoding('utf8');
			child.stdout.on('data', (chunk) => {
				stdout += chunk;
			});

			child.stderr.setEncoding('utf8');
			child.stderr.on('data', (chunk) => {
				stderr += chunk;
			});
			child.on('error', reject);
			child.on('close', code => resolve({ code: code, stdout: stdout, stderr: stderr }));
		});
	}

	_npmError(message, result) {
		const err = Error(message);
		err.code = result.code;
		err.stderr = result.stderr;
		err.stdout = result.stdout;
		return err;
	}

	async _getVersion(correlationId, repo, repPath, offset) {
		const filePath = path.join(repPath, 'package.json');
		const file = await fs.readFile(filePath, 'utf8');
		if (String.isNullOrEmpty(file))
			throw Error('Invalid package.json file for versioning; expected in the <app root> folder.');

		const packageObj = JSON.parse(file);
		if (!packageObj)
			throw Error('Invalid package.json file for versioning.');

		return packageObj.version;
	}
}

export default NpmActionBuildService;
