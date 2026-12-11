![GitHub package.json version](https://img.shields.io/github/package-json/v/thzero/thzero-library_cli_build)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

# thzero-library_cli_build

A cli build tool for the opinonated @thzero/library packages.

## CLI

The tool includes a command line interface application that performs builds of the @thzero/library stack.  It has a couple of modes.

* Dependency Check which performs the following on each repo in a build.
  * Checks npm for any dependency updates.
  * If dependency updates
    * Performs an npm install.
    * Increments the package version.
  * Checks git status.
  * If changes are detected
    * Submits a commit both local and remote.
    * Creates a new build pull request and automatically merges the request.
* Version Update which performs the following on each repo in a build.
  * Increments the package version.
  * Creates a new build pull request and automatically merges the request.

### Usage

```
library-cli-build <options>

--help, --h :: help

--version, --v :: cli version

--branch, --r <branch> :: name of a branch to be cloned, defaults to 'dev'
--build, --b <build label> :: name of the build specified in the configuration to be processed :: required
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
--working, --w :: working path
```

#### Help

```
library-cli-build --help
```

#### Version

```
library-cli-build --version
```

##### Build examples

##### Dependency Check

```
library-cli-build --build <build label> --type dependencyCheck
```

By default a dependency check exits with `0` whether or not upgrades are available, and `1` when the build fails.  Adding `--detailedExitCode` lets a scheduler tell whether an update is needed, and how risky it is.  The codes follow the breaking changes status at the top of the report.

```
library-cli-build --build <build label> --type dependencyCheck --detailedExitCode
```

| Exit code | Meaning |
| --- | --- |
| `0` | Every repo is up to date. |
| `1` | The build failed. |
| `2` | 🟢 Upgrades are available, and every one is a backwards-compatible patch or minor update. |
| `3` | 🟡 Upgrades are available, and the only ones that may break are 0.x packages, where any change, even a patch, may break. |
| `4` | 🔴 Upgrades are available, and at least one is a major upgrade that may break the API. |

A scheduler can run the update on `2` or `3`, and hold `4` for review.  The @thzero libraries are all 0.x, so holding on `3` would hold nearly every run that picks up one of them.

##### Patch Version Increment

Increments the patch version, for example `0.18.16` becomes `0.18.17`.  This is the default when no other version option is specified.

```
library-cli-build --build <build label> --type versionOnly --label "version update"
```

##### Minor Version Increment

Increments the minor version and resets the patch version, for example `0.18.16` becomes `0.19.0`.

```
library-cli-build --build <build label> --type versionOnly --label "minor version update" --minorIncrement
```

##### Major Version Increment

Increments the major version and resets the minor and patch versions, for example `0.18.16` becomes `1.0.0`.

```
library-cli-build --build <build label> --type versionOnly --label "major version update" --majorIncrement
```

##### Explicit Version

Sets the major and/or minor version to a specific value; the patch version is left unchanged.  Cannot be combined with `--majorIncrement` or `--minorIncrement`.

```
library-cli-build --build <build label> --type versionOnly --label "version update" --major 1 --minor 0
```

##### Pull Request Only

Opens a pull request from `dev` to `master` for each repo and merges it, without cloning, versioning, or publishing anything.  Use it after pushing a change straight to `dev` - a workflow edit, say - that needs to reach `master` across the stack.  `--label` becomes the pull request title and is required.

```
library-cli-build --build <build label> --type mergeOnly --label "workflow updates"
```

##### Filtering Repos

Any build type can be limited to a subset of the repos in `builds.json`.  Patterns match the whole repo name, are case insensitive, and `*` matches any sequence of characters.  Groups are kept only when something under them matches, so nesting order and the `wait` flags still apply.

```
--filter "library_id*,library_common*,library_server*"   :: the id, common, and server repos
--filter "library_client*"                               :: the client repos
--filter "library_common"                                :: exactly one repo, not library_common_service
--filter "*vue3*"                                        :: every vue3 repo, wherever it is nested
```

The build fails if the filter matches nothing, rather than quietly doing no work.

##### Running Repos In Parallel

Repos are processed one at a time by default.  `--parallel` runs consecutive sibling repos marked `"wait": false` together, since that flag already declares nothing downstream is waiting on them.  A group, or any repo marked `"wait": true`, is a barrier and still runs on its own, so dependency ordering is unchanged.

```
library-cli-build --build <build label> --type standard --label update --parallel
library-cli-build --build <build label> --type standard --label update --parallel 8
```

The count defaults to 4.  Leave the flag off to keep the build strictly sequential.

##### npm Scripts

The same version builds are available as npm scripts against the `default` build.

```
npm run start                :: standard build
npm run start-dc             :: dependency check only
npm run start-copyright      :: license copyright update
npm run start-version        :: patch version increment
npm run start-version-minor  :: minor version increment
npm run start-version-major  :: major version increment
npm run start-merge          :: pull request and merge, every repo in the build
npm run start-merge-client   :: pull request and merge, the client repos
npm run start-merge-core     :: pull request and merge, the id, common, and server repos
```

##### Dry Run

Adding `--dryRun` processes the build as normal - clone, dependency update, license, version, and status all run against the throwaway clones under `working/source` - but nothing leaves the machine.  The `commit`, `merge`, and `publish` actions log what they would have done instead of doing it, so the build log shows the full plan.

```
library-cli-build --build <build label> --type versionOnly --label "major version update" --majorIncrement --dryRun
```

The npm scripts take it as a passthrough argument.

```
npm run start-version-major -- --dryRun
```

| Action | Dry run behavior |
|--------|------------------|
| `clean`, `clone`, `pull`, `copy`, `status`, `dependencyCheck`, `dependencyUpdate`, `license`, `version`, `versionAlways` | Run as normal.  These only write to the throwaway clones under `working/source`, which the `clean` action removes on the next run. |
| `commit` | Logs the label and the files that would have been committed.  Nothing is staged, committed, or pushed. |
| `merge`, `mergeOnly` | Logs the pull request that would have been created and merged.  No GitHub API calls are made. |
| `publish` | Logs the `<scope>/<package>@<version>` that would have been published.  No publish clone, no `npm install`, and no `npm publish`. |

## Development

### Tests

Unit tests run on the Node test runner; there is no test framework to install.  They exercise the actions and the build process directly, using temporary git repositories and stubbed services, and never reach the network.

```
npm test
```

Integration tests reach the npm registry and spawn `npm`, so they are kept separate.

```
npm run test:integration
npm run test:all            :: both suites
```

| Suite | Covers |
|-------|--------|
| `test/unit/version.test.js` | Version increments - patch, minor, major, explicit values, and the date stamp. |
| `test/unit/cli.test.js` | Argument parsing, aliases, conflicting flags, and numeric validation. |
| `test/unit/actions.test.js` | Clone targets, publish paths, the license year, pull requests, and workflow polling. |
| `test/unit/process.test.js` | Build type action selection, build log steps, repo walking, and parallel batching. |
| `test/unit/filter.test.js` | Repo filter patterns and tree pruning. |
| `test/unit/boot.test.js` | That every startup path returns a response, so exit codes are correct. |
| `test/integration/npm.test.js` | The registry version check and the npm publish arguments. |

### Linting

```
npm run lint
```

## Actions

Each build type is composed of a set of named actions that are executed in sequence for every repo in a build. The following actions are available.

### Git Actions

| Action | Description |
|--------|-------------|
| `clone` | Clones the repository from the remote source into the local working directory using the configured branch (defaults to `dev`). |
| `pull` | Pulls the latest changes from the remote into the local working directory. |
| `status` | Checks the local git status. If any changes are detected the repo is marked as dirty, triggering downstream actions such as version increment and commit. |
| `commit` | Stages all changes, commits with the current label, and pushes to the remote. Only runs when the repo is marked dirty. |

### GitHub Actions

| Action | Description |
|--------|-------------|
| `merge` | Creates a GitHub pull request from the repo's branch (`dev` by default) to its `branchBase` (`master` by default) and merges it. Only runs when the repo is marked dirty. If a pull request between the branches is already open, that one is merged instead. If `wait` is set on the repo, the merge waits for the workflow runs the pull request started (its tests): up to a minute for them to appear, then up to ten minutes for them to finish. The pull request is merged only when every run passes; otherwise it is left open and the build stops. |
| `mergeOnly` | The same as `merge`, but runs regardless of dirty state. Requires `--label`, which becomes the pull request title. |

### NCU (npm-check-updates) Actions

| Action | Description |
|--------|-------------|
| `dependencyCheck` | Checks each repo's `package.json` for available npm dependency upgrades without applying them. Results are passed to any configured plugins (e.g. `dependencyCheckAccumulate`). Registry lookups are cached in `working/.ncu-cache.json` for 30 minutes, so a dependency shared by many repos is looked up once. |
| `dependencyUpdate` | Checks for and applies available npm dependency upgrades to `package.json`, then marks the repo as dirty for subsequent commit. The updates applied are passed to any configured plugins (e.g. `dependencyUpdateAccumulate`). Never cached: a build publishes libraries partway through, and the repos after them must see the new versions. |

### Version Actions

| Action | Description |
|--------|-------------|
| `version` | Updates the package version and the version date in `package.json`. Only runs when the repo is marked dirty. The segment that is bumped is determined by the version options described in [Usage](#usage); the patch version is incremented by default. |
| `versionAlways` | The same as `version`, but runs regardless of whether the repo is dirty. |

### License Actions

| Action | Description |
|--------|-------------|
| `license` | Updates the copyright year range in `license.md` to the current year. Marks the repo as dirty if a change is made. |

### Publish Actions

| Action | Description |
|--------|-------------|
| `publish` | Clones the repo into the `publish/` working directory, fetches publish dependencies, and publishes the package to npm. Only runs when the repo is dirty or `publishOnly` is also active. |
| `publishOnly` | Forces the publish action to run regardless of dirty state. |
| `publishDependencyFetch` | Runs `npm install --omit=dev` in the publish clone before publishing. Off unless a build type names it: npm never ships `node_modules` in the tarball, so it only matters for a repo with a `prepare` or `prepack` script. |

## Build Types

A build type defines the ordered set of actions to execute for each repo. The following built-in build types are available and configured in `config/default.json`.

| Type | Actions | Description |
|------|---------|-------------|
| `dependencyCheck` | `clone` → `dependencyCheck` | Clones each repo and checks for available npm dependency updates. No changes are written. |
| `license` | `clone` → `license` → `version` → `commit` → `merge` → `publish` | Updates the copyright year, bumps the version, commits, merges via pull request, and publishes. |
| `mergeOnly` | `mergeOnly` | Opens and merges a pull request for each repo. No clone, no version change, no publish - for changes already pushed to `dev`. |
| `publishOnly` | `publishOnly` | Republishes the current package to npm without any git operations or version changes. |
| `pullRequestOnly` | `pull` | Pulls the latest changes from remote for each repo only. |
| `standard` | `clone` → `dependencyUpdate` → `status` → `version` → `commit` → `merge` → `publish` | Full build: updates dependencies, checks status, bumps version if dirty, commits, merges via pull request, and publishes. |
| `versionOnly` | `clone` → `versionAlways` → `commit` → `merge` → `publish` | Bumps the version unconditionally, commits, merges, and publishes. |

Custom build types can be added to the `app.buildTypes` array in configuration by specifying a `tag` and an ordered list of `actions`.

## Plugins

A build type can list `plugins`, which collect results from its actions across every repo and report on them at the end of the run. Each plugin prints its report to the console and writes it as markdown to `<plugin>.md` in the working directory.

| Plugin | Listens to | Description |
|--------|------------|-------------|
| `dependencyCheckAccumulate` | `dependencyCheck` | Reports the available dependency upgrades for each repo, used by the `dependencyCheck` build type. Writes `dependencyCheckAccumulate.md`. |
| `dependencyUpdateAccumulate` | `dependencyUpdate` | Reports the dependency updates applied to each repo, used by the `standard` build type. Writes `dependencyUpdateAccumulate.md`. |

Both reports open with whether anything breaks: 🟢 nothing breaks (patch and minor upgrades only), 🟡 only 0.x upgrades, which may break, or 🔴 major upgrades, listed with every repo they affect. Each repo's upgrades follow, then the totals with the version each dependency goes to.

## Configuration

Configuration must be set up.  This involved a couple of steps:

* Specifying the owner of the repos.
  * It is currently assuming that all repos are owned by the same owner.
* Setting the GitHub token.
* Configuring a build configuration.

### Configuration

```
"app": {
    "owner": "<github owner; required>",
    "tokens": {
        "github": "<github token; or the GITHUB_TOKEN environment variable>",
        "npm": "<npm token; or the NPM_TOKEN environment variable>"
    }
}
```

Each token is only read when an action first needs it: the GitHub token for `merge`, the npm token for `publish`. A dependency check or a `--dryRun` runs without either.

Every run writes its log to `working/logs/<build>_<timestamp>.json`; the summary at the end of the run gives the path.

#### Build Configuration

In order run a build, the build label must be defined in the configuration.  This determines what repos are to be processed as part of the build, what type of build process to run, and other configuration details.

```
"app": {
    "builds": [ <array of build label objects> ]
}
```

#### Build Label

Each build label has the following format.

```
{
  "name": "<build label>",
  "type": "<build type tag; default is 'standard'>",
  "repos": [ <array of repo objects> ]
}
```

#### Build Label Repo

Each build label repo has the following format.

```
{
  "repo": "<repo name>",
  "branch": "<branch name; optional, overrides args branch, defaults to 'dev'>",
  "branchBase": "<branch pull requests merge into; optional, defaults to 'master'>",
  "dependencyReject": [ "<package names to exclude from dependency checks; optional>" ],
  "wait": <true/false, whether the merge waits for the pull request's workflow runs to pass first; also keeps the repo out of --parallel batches; default is false>
}
```