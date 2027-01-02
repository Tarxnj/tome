# Install and verify tome

Use Node.js 26.15.1 LTS and npm 12 for development. The [Node version file](../.node-version) and [package manifest](../package.json) record the tested versions. tome also supports Node.js 22.19.0 with npm 11. The source archive is an npm workspace. It includes the private `@tome/*` packages and a lockfile. An application can also install the prepared release kit.

To use tome as an app, [install the host and browser workspace](../README.md#install-the-workspace) or [build the native desktop app](../apps/workspace/docs/desktop-and-cli.md#tauri-2-desktop-app). Both use the same local host. The [desktop tour](../apps/workspace/docs/desktop.md) explains which features need a model, a connected service or a second device.

The [managed desktop updater](../apps/workspace/docs/desktop-and-cli.md#restart-update-or-remove) checks the original GitHub repository's `main` branch. Choose **Update and restart** to build a specific commit. Keep Git, npm and the native build tools installed. For a development checkout, pull the changes and repeat the build steps below.

## Node.js versions

Run `node --version` in the shell that starts tome. Use a stable release that satisfies `>=22.19.0 <26 || >=26.15.1`. CI tests Node 22.19.0, 24 and the [pinned Node 26 release](../.node-version).

**Node 26 requires 26.15.1 or later.** Earlier 26.x versions have a [critical JSON parser vulnerability](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability). Node 22 and 24 are unaffected by this issue. The installer and host reject affected runtimes. Updating npm alone leaves Node unchanged.

After a Node upgrade, restart existing processes. Check the runtime on each host, including SSH machines. A managed Linux desktop launcher and a background service can remember the Node path used at setup. If that path changed, disable the background service, update the managed app with the new Node binary, then enable the service again. For a system service, check the executable in `ExecStart`.

## Set up a source checkout

Extract the source archive and run these commands from its root.

```sh
npm ci --ignore-scripts
npm run build
npm exec --no -- tome-ai --help
```

`npm ci` uses the supplied lockfile and links the local workspace packages. `build` produces their `dist` JavaScript, declarations, catalogs, and bundled assets. Run the build before executing applications that import `@tome/*`. The CLI launcher exists before the build so a clean install can create its command link.

Go 1.24 or later is optional on the build computer. It adds [native SSH workers](../packages/environments/README.md) for Windows and for remote computers without a supported Node.js runtime. Without a suitable Go installation, you can still use the local app and SSH workspaces on supported Unix hosts with Node.js.

Start the included agent workspace with `npm start`. For the CLI, use `npm exec --no -- tome --help`. Run `npm run check:app` and `npm run test:app` for the application or `npm run check:framework` and `npm run test:framework` for the framework. The [browser and device checks](../apps/workspace/docs/local-verification.md) exercise the application.

Save an application file in this repository to use its workspace links, or install private tarballs into a separate application. The [scripted example](framework.md#run-an-agent) and [durable workflow tutorial](durable-workflows.md) need no provider account.

A first installation needs registry access for third-party dependencies, or a populated npm cache. With the exact dependencies already cached, use `npm ci --offline --ignore-scripts`. tome's Node implementations do not require a Rust toolchain or a native compilation step. Optional browser acceptance has separate host dependencies below.

## Run the source checks

```sh
npm run verify
npm run examples
```

`verify` checks Biome lint and formatting, builds the workspaces, checks TypeScript and package/import boundaries, and runs the Vitest suite. `examples` runs the included Node application examples in their deterministic local mode. The runner adds `--smoke` to the HTTP/SSE example so the test exits after its local checks. Running an individual script directly can use a provider when you have explicitly configured the key that script checks. [Example coverage](../examples/README.md)

TypeScript checks indexed reads, return paths, method overrides and switch fallthrough in the framework and workspace. The [plugin consumer](../apps/workspace/test/types/plugin-consumer.test-d.ts) also checks the built declarations with `exactOptionalPropertyTypes` enabled and `skipLibCheck` disabled. Check [the package map](layout.md#packages) and [the app feature index](../apps/workspace/docs/source-layout.md#feature-index) when adding or renaming a package or plugin.

### Memory and recovery tests

After `npm run build`, run these checks at the repository root.

- `npm run test:evals` runs a deterministic selection from the app suite. It uses a scripted model, real tools, temporary files and Git checkouts. A denied action must leave the target untouched. No provider account is needed.
- `npm run test:reliability` checks that expired transaction tokens release their store and staged writes. It also exercises readers, signal fanout, document reopen, nested attachments, child selection and backup recovery. The backup check stops a writer after a block reaches disk, restores the previous revision and verifies that a retry saves the new contents. The memory checks run in separate Node processes. Each measurement waits for four asynchronous major collections. The checks require every tracked object to be released and report the indices of any that remain. They check observable release and recovery, including whether a retained unsubscribe function keeps a closed view or SQLite connection alive. Heap and timing numbers depend on the machine.
- `npm run test:postgres` needs Bash, PostgreSQL server tools and a `pg` driver. Run as a regular user. The script creates a temporary private Unix socket, starts a separate cluster with network listeners off, tests concurrent claims, child cleanup, replay and transaction failures, then interrupts work between an external effect and its checkpoint. It restarts the database and compares receivers with and without duplicate protection. The exit trap stops the temporary cluster and removes its directory.

```sh
export PATH="$(pg_config --bindir):$PATH"
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-fund --no-audit pg@8.23.1
NODE_PATH="$tools/node_modules" npm run test:postgres
rm -r -- "$tools"
```

The [verification workflow](../.github/workflows/verify.yml) runs these behavior cases with the app suite. The Linux Node 26 job also runs the retention and PostgreSQL checks. If an activity contacts another service, give the receiver a stable request key so a retry can reuse the result.

### Individual checks

```sh
npm run format:check
npm run build
npm run check
npm test
```

Use [troubleshooting](troubleshooting.md) when a command fails. The [API reference](api/README.md) is documentation, while the package `dist` declarations used by TypeScript are build output. A clean source archive still needs a build.

## Install a private release bundle

If you have a separately supplied tome bundle, extract it and run these commands in the directory containing its `package.json`, lockfile, and `packages/` folder:

```sh
npm ci --ignore-scripts
npm exec --no -- tome-ai --help
```

After installation, `npm run examples` also works from the extracted bundle. Keep the manifest, lockfile, `packages/`, `examples/`, and runner files together. The manifest selects local package tarballs, while their third-party dependencies come from the registry or npm cache. A verified bundle can install without a source build. It includes the executable Node examples and their runner. Source development checks remain part of a checkout.

## Use packages in another application

For a complete local bundle, write your application beside its installed manifest. Public `@tome/*` imports then resolve from that application's `node_modules`.

An application that only needs the plugin host and client needs the [kit package](../packages/kit/README.md) and telemetry. npm installs TypeBox as a dependency.

```sh
npm install --ignore-scripts /absolute/path/to/bundle/packages/tome-kit-*.tgz /absolute/path/to/bundle/packages/tome-telemetry-*.tgz
```

For a smaller application, install the required local tarballs together. A standalone SQLite workflow needs the engine, core, kit and telemetry packages. For example, from an application with an ESM `package.json`:

```sh
npm install --ignore-scripts /absolute/path/to/bundle/packages/tome-engine-sqlite-*.tgz /absolute/path/to/bundle/packages/tome-core-*.tgz /absolute/path/to/bundle/packages/tome-kit-*.tgz /absolute/path/to/bundle/packages/tome-telemetry-*.tgz
```

Each glob must select one matching version. These are local file arguments, not a request to fetch unpublished tome packages. An agent application also needs its internal workspace dependencies at the same version; installing the supplied complete bundle is the simplest path. Consult each [package guide](framework.md#packages) for its direct dependencies and supported subpaths.

Use `"type": "module"` in your application's manifest. Import exported package paths. For example, use `@tome/kit/sqlite/node` for the Node database opener.

## Build and verify a local bundle

From a built source checkout, choose an empty output directory:

```sh
npm run pack -- /absolute/path/to/tome-bundle
npm run verify:packages -- /absolute/path/to/tome-bundle
```

Packing writes local tarballs without publishing them. Before running npm in the bundle, verification checks the copied files against `SHA256SUMS`. This detects changed or missing files. Obtain the bundle and its checksums from a trusted source.

For a new bundle, verification uses the workspace lockfile to select third-party packages offline. It drops unused packages and optional app integrations. For a previously verified bundle, it checks the supplied lockfile again. Each third-party package must match a name, version and integrity hash from the workspace lock and have a matching entry in `THIRD_PARTY_NOTICES.txt`. When a dependency changes, review its license and notice files, update the version and text references, and pack into a new directory.

Verification installs the tarballs outside the workspace, checks exported paths and documentation links, and runs the offline consumers. It runs `--help` for `tome-store`, `tome-ai`, `tome-eval` and `tome-tunnel`. The [input reader](../scripts/fixtures/input-reader.mts) checks a typed form and resolves linked schemas offline with runtime code generation disabled. The [image check](../scripts/fixtures/image-worker.mjs) cancels a request, starts a new worker, verifies JPEG rotation and encoded size, and waits for both workers to close. It fails on a silent fallback to inline processing. The [terminal check](../scripts/fixtures/terminal-extension.mjs) mounts a renderer, withdraws permission during confirmation and verifies that closing the terminal releases its worker and input stream.

The checkout’s compiler type-checks every packaged TypeScript example against the installed declarations and checks each documented export with the appropriate Node or Workers types. With `verbatimModuleSyntax: true` and `skipLibCheck: false`, a runtime export that TypeScript sees only as a type fails the check. The temporary installs get only the extra dependencies the type fixtures need.

The first install needs registry access or cached third-party dependencies. Two smaller installs reuse the reviewed lock offline. One runs the plugin, live application, shared state, versioned document, incremental backup and terminal dashboard examples with kit and its dependencies. The other runs the checkpoint example with the SQLite engine and its dependencies. Verification checks that the consumer lock stayed unchanged before writing it and its checksum to the bundle.

After `npm ci` in a bundle, open `node_modules/@tome/agent/docs/README.md` in your editor or Markdown viewer. The API index is `node_modules/@tome/agent/docs/api/README.md`. The framework overview is `node_modules/@tome/agent/docs/framework.md`, and the example index and viewable source are under `node_modules/@tome/agent/docs/examples/`. The bundle README links to these installed pages. The package documentation includes the [guide](README.md), [specification](spec.md), and [API index](api/README.md). Source-only examples and implementation paths are identified as repository references when they are not included in a package.

## Verify Workers and browser entry points

Run the local Workers checks independently with:

```sh
npm run test:workers
```

They use the pinned workerd/Miniflare development dependency and require no Cloudflare account or deployment. The checks cover the shipped Workers entry points. Application-supplied scheduler adapters need their own validation.

For the packed browser acceptance, install Chromium, ChromeDriver, and Python 3, then run:

```sh
npm run test:browser
```

This check builds a separate installed browser consumer and exercises offline reload with OPFS and IndexedDB. The test switches between dedicated workers, checks interrupted writes and verifies recovery. It is separate from `npm run verify`. See the [browser package guide](../packages/browser/README.md) for host support, asset delivery, worker ownership, and the boundaries of its offline guarantees.

## Measure local throughput

Run the reproducible local throughput and latency suite with:

```sh
npm run benchmark
```

The benchmark runs multiple trials after warmup, reports median, range, p50, p95, p99, CPU percentage, and error counts, and writes SQLite files to a disk-backed directory rather than a RAM tmpfs when one is available.

To isolate how fast a reader applies a single edit to 5,000 rows, run `npm run benchmark -- --only=delta_writable,delta_immutable`. Both workloads verify every change and check that the prior value stays intact. The immutable workload also checks that unchanged rows keep their identity. These timings exclude the initial snapshot, network transport, schema validation and rendering.

## Measure workspace extensions

After `npm run build`, run `npm run benchmark:extensions`. This [local test](../scripts/benchmark-extensions.mjs) uses a temporary workspace and a simulated model. It starts a fresh host process for each phase. No provider account is required.

The baseline uses an empty workspace. The other runs use 10, 25 and 50 extensions. Each extension supplies a service, a tool, a result card and a panel with 120 rows. The test installs the extensions, restarts the host, updates the extensions and disables them. It then enables them, calls every tool once and removes the extensions.

Each line reports one phase as JSON. `startToViewsMs` measures server import through the first verified view response. `rssMiB` measures resident host memory at that point. Each action reports total time and the median and 95th percentile for sequential local HTTP requests, in milliseconds. The command fails if a request, registration, view or tool result fails its check.

The timings exclude building extensions, rendering a window and external services. Repeat on the target machine with comparable system load before you compare changes. For a visual check, use the [workspace browser tests](../apps/workspace/docs/local-verification.md).
