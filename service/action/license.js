import fs from 'fs';
import path from 'path';

import ActionBuildService from './index.js';

class LicenseActionBuildService extends ActionBuildService {
	constructor() {
		super();
	}

	async _process(correlationId, buildLog, repo, offset) {
		const pathLicense = path.join(repo.path, 'license.md');
		if (!fs.existsSync(pathLicense))
			return this._success(correlationId);
		
		let year = !String.isNullOrEmpty(buildLog.args.year) ? parseInt(buildLog.args.year) : new Date().getFullYear();

		const license = await fs.promises.readFile(pathLicense, 'utf8');
		if (String.isNullOrEmpty(license))
			return this._success(correlationId);

		// only the year range on a copyright line, not any other NNNN-NNNN in
		// the text
		const regex = /^(.*copyright.*?\b)([0-9]{4})-([0-9]{4})\b/gim;
		const license2 = license.replaceAll(regex, '$1$2-' + year);
		if (license === license2)
			return this._success(correlationId);

		await fs.promises.writeFile(pathLicense, license2);

		this._info(`copyright updated to ${year}.`, offset);

		repo.dirty = true;
		if (String.isNullOrEmpty(repo.label))
			repo.label = 'copyright update';

		return this._success(correlationId);
	}

	get _prefix() {
		return '';
	}

	get _step() {
		return 'license';
	}
}

export default LicenseActionBuildService;
