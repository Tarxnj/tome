import { PackageTransaction, writePointer } from "./package-transaction.ts";
import { packageId, pluginRequirements, resolvePluginGroup } from "./package-group.ts";
import { registryUrl, npmRegistry } from "../http/registry-url.ts";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isBuiltin, registerHooks } from "node:module";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isAsyncFunction, isPromise } from "node:util/types";
import { promisify } from "node:util";
import { warn } from "../error-message.ts";
import { readSchema } from "../transport/schema.ts";
import { ModuleSource, ModuleSourceChanged } from "./module-source.ts";
import { PluginPackageReview, PluginPackageSource, PluginPackageTarget } from "./package-types.ts";
import { packageEntry, dependencyLock, filesRevision, skippedScripts } from "./package-review.ts";
import { sha256Hex } from "./revision-store.ts";

const runFile = promisify(execFile);

// The bundled runtime may have no npm of its own. Keep registry arguments out of cmd.exe.
function windowsNpm() {
	const cli = "node_modules/npm/bin/npm-cli.js";
	const local = join(dirname(process.execPath), cli);
	if (existsSync(local)) return local;
	for (const dir of (process.env.PATH ?? "").split(delimiter)) {
		if (isAbsolute(dir) && existsSync(join(dir, "npm.cmd")) && existsSync(join(dir, cli))) return join(dir, cli);
	}
	throw new Error("Install npm with Node.js on the host and add its directory to PATH.");
}

function normalizeSource(input: unknown): PluginPackageTarget {
	const source = readSchema(PluginPackageTarget, input);
	if (source.kind === "npm") {
		return { ...source, registry: npmRegistry(source.registry) };
	}
	if (isAbsolute(source.repository)) return { ...source, repository: resolve(source.repository) };
	const url = new URL(source.repository);
	if (url.protocol === "file:") {
		if (url.hostname || url.search || url.hash) throw new Error("Use a local repository without URL options.");
		fileURLToPath(url);
	} else registryUrl(source.repository);
	return source;
}

function reviewRevision({ revision: _revision, ...review }: PluginPackageReview) {
	return sha256Hex(JSON.stringify(review));
}

function validIdentity(review: PluginPackageReview) {
	return (
		reviewRevision(review) === review.revision &&
		packageId(readSchema(PluginPackageSource, normalizeSource(review.source))) === review.id
	);
}

/** Stage untrusted packages in private project directories. No package code, scripts or Git hooks run.
 * Accepting a review creates an offer. The application still owns authorization and activation. */
export class ModulePackages {
	readonly #dir: string;
	readonly #imports = new Map<string, string>();
	constructor(dataDir: string, options: { imports?: Readonly<Record<string, string>> } = {}) {
		this.#dir = join(resolve(dataDir), "modules", "packages");
		for (const [name, path] of Object.entries(options.imports ?? {})) {
			if (
				!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*)*$/.test(name) ||
				isBuiltin(name) ||
				!isAbsolute(path)
			)
				throw new TypeError("A host import needs an exact package name and an absolute file path.");
			this.#imports.set(name, pathToFileURL(path).href);
		}
	}

	/** Resolve host imports only while loading a trusted, verified entry by its exact file URL. */
	async load<T>(path: string, read: (file: string) => Promise<T>): Promise<T> {
		if (!this.#imports.size) return read(path);
		const entry = pathToFileURL(realpathSync(path)).href;
		const hook = registerHooks({
			resolve: (name, context, next) => {
				const url = context.parentURL === entry && this.#imports.get(name);
				return url ? { url, shortCircuit: true } : next(name, context);
			},
		});
		try {
			return await read(path);
		} finally {
			hook.deregister();
		}
	}

	#pending(stage: string) {
		if (!/^[a-f0-9-]{36}$/.test(stage)) throw new Error("Invalid package stage.");
		return join(this.#dir, "pending", stage);
	}
	#accepted(review: PluginPackageReview) {
		return join(this.#dir, "accepted", review.id, review.revision);
	}
	async #run(command: string, args: string[], cwd: string, stage: string, signal?: AbortSignal) {
		const home = join(stage, "home");
		mkdirSync(home, { recursive: true, mode: 0o700 });
		const config = join(home, "empty-config");
		writeFileSync(config, "", { mode: 0o600 });
		const globalConfig = join(home, "empty-global-config");
		writeFileSync(globalConfig, "", { mode: 0o600 });
		const env: NodeJS.ProcessEnv = {
			PATH: process.env.PATH,
			...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
			HOME: home,
			USERPROFILE: home,
			TMPDIR: home,
			TMP: home,
			TEMP: home,
			XDG_CONFIG_HOME: home,
			GIT_CONFIG_NOSYSTEM: "1",
			GIT_CONFIG_GLOBAL: config,
			GIT_CONFIG_SYSTEM: config,
			GIT_TERMINAL_PROMPT: "0",
			npm_config_userconfig: config,
			npm_config_globalconfig: globalConfig,
			npm_config_prefix: home,
			npm_config_cache: join(stage, "cache"),
			npm_config_ignore_scripts: "true",
			npm_config_audit: "false",
			npm_config_fund: "false",
			npm_config_update_notifier: "false",
			npm_config_logs_max: "0",
			// Registry dependencies cannot invoke Git, including prepare scripts for Git dependencies.
			npm_config_git: join(home, "disabled-git"),
		};
		try {
			await runFile(command, args, {
				cwd,
				env,
				signal,
				timeout: 120_000,
				maxBuffer: 1024 * 1024,
				windowsHide: true,
			});
		} catch (error) {
			signal?.throwIfAborted();
			throw new Error(
				`${command === "git" ? "Git" : "npm"} could not stage this pinned package. Check the source, lockfile and registry availability.`,
				{ cause: error },
			);
		}
	}
	#npm(args: string[], cwd: string, stage: string, signal?: AbortSignal) {
		const windows = process.platform === "win32";
		return this.#run(
			windows ? process.execPath : "npm",
			[
				...(windows ? [windowsNpm()] : []),
				...args,
				"--ignore-scripts",
				"--no-audit",
				"--no-fund",
				"--workspaces=false",
				"--install-links=false",
				"--omit=dev",
			],
			cwd,
			stage,
			signal,
		);
	}

	/** Resolve the pinned dependency graph without loading any of the staged modules. The requested plugin is last. */
	async stageGroup(
		input: unknown,
		options: { signal?: AbortSignal; installed?: (id: string, name: string) => string | undefined } = {},
	) {
		const stages: PluginPackageReview[] = [];
		const stage = async (source: unknown) => {
			const review = await this.stage(source, options);
			stages.push(review);
			return review;
		};
		try {
			return await resolvePluginGroup(await stage(input), stage, options.installed);
		} catch (error) {
			this.discardGroup(stages);
			throw error;
		}
	}
	async stage(input: unknown, options: { signal?: AbortSignal } = {}): Promise<PluginPackageReview> {
		const target = normalizeSource(input);
		let source: PluginPackageSource;
		let ref: PluginPackageReview["ref"];
		options.signal?.throwIfAborted();
		const stage = randomUUID();
		const dir = this.#pending(stage);
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		const install = join(dir, "install");
		let root: string;
		let lockSource: string;
		let pinned: ReturnType<typeof dependencyLock>;
		let selected: ReturnType<typeof packageEntry> | undefined;
		try {
			mkdirSync(install, { mode: 0o700 });
			if (target.kind === "git") {
				root = join(dir, "source");
				mkdirSync(root, { mode: 0o700 });
				const hooks = join(dir, "empty-hooks");
				mkdirSync(hooks, { mode: 0o700 });
				const git = (args: string[]) =>
					this.#run(
						"git",
						[
							"-c",
							`core.hooksPath=${hooks}`,
							"-c",
							"core.fsmonitor=false",
							"-c",
							"protocol.ext.allow=never",
							...args,
						],
						root,
						dir,
						options.signal,
					);
				await git(["init", `--template=${hooks}`, "."]);
				let refspec: string;
				if ("commit" in target) refspec = target.commit;
				else {
					ref = "branch" in target ? { kind: "branch", name: target.branch } : { kind: "tag", name: target.tag };
					refspec = `refs/${ref.kind === "branch" ? "heads" : "tags"}/${ref.name}`;
					await git(["check-ref-format", refspec]);
				}
				await git(["fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", "--", target.repository, refspec]);
				await git(["checkout", "--detach", "FETCH_HEAD"]);
				const head = readFileSync(join(root, ".git", "HEAD"), "utf8").trim();
				if (
					!/^[a-f0-9]{40}$/.test(head) ||
					("commit" in target && head !== target.commit) ||
					existsSync(join(root, ".gitmodules"))
				)
					throw new Error("Use the exact repository commit without submodules.");
				source = {
					kind: "git",
					repository: target.repository,
					commit: head,
					...(target.plugin && { plugin: target.plugin }),
				};
				rmSync(join(root, ".git"), { recursive: true, force: true });
				filesRevision(root, true);
				selected = packageEntry(root, source);
				lockSource = readFileSync(join(root, "package-lock.json"), "utf8");
				pinned = dependencyLock(lockSource);
				writeFileSync(join(install, "package.json"), readFileSync(join(root, "package.json")));
				writeFileSync(join(install, "package-lock.json"), lockSource);
				// npm never reads the repository's .npmrc, hook configuration or scripts.
				await this.#npm(["ci"], install, dir, options.signal);
				if (existsSync(join(install, "node_modules")))
					renameSync(join(install, "node_modules"), join(root, "node_modules"));
			} else {
				source = target;
				root = install;
				writeFileSync(
					join(root, "package.json"),
					JSON.stringify({
						name: "tome-plugin-stage",
						version: "0.0.0",
						private: true,
						dependencies: { [source.name]: source.version },
					}),
				);
				const registry = `--registry=${source.registry}`;
				await this.#npm(["install", "--package-lock-only", registry], root, dir, options.signal);
				lockSource = readFileSync(join(root, "package-lock.json"), "utf8");
				pinned = dependencyLock(lockSource, source.registry);
				if (pinned.lock.packages[`node_modules/${source.name}`]?.version !== source.version)
					throw new Error("The registry did not resolve the exact requested version.");
				await this.#npm(["ci", registry], root, dir, options.signal);
			}
			options.signal?.throwIfAborted();
			const { lock, dependencies } = pinned;
			const files = filesRevision(root);
			const { directory, entry, name, version, path, requires } = selected ?? packageEntry(root, source);
			const compiled = await new ModuleSource(entry, {
				root,
				hostImports: [...this.#imports.keys()],
			}).read();
			if (Buffer.byteLength(compiled.source) > 8 * 1024 * 1024)
				throw new Error("A compiled plugin exceeds the 8 MiB limit.");
			if (filesRevision(root) !== files)
				throw new ModuleSourceChanged("The package changed during staging. Stage it again.");
			const review: PluginPackageReview = {
				stage,
				id: packageId(source),
				...(requires?.length && { requiredPlugins: pluginRequirements(source, requires) }),
				source,
				...(ref && { ref }),
				revision: "",
				moduleRevision: sha256Hex(compiled.source),
				lockRevision: sha256Hex(lockSource),
				filesRevision: files,
				name,
				version,
				entry: path,
				dependencies,
				skippedScripts: skippedScripts(root, directory, lock),
			};
			review.revision = reviewRevision(review);
			readSchema(PluginPackageReview, review);
			writeFileSync(join(dir, "module.mjs"), compiled.source, { mode: 0o600, flag: "wx", flush: true });
			writeFileSync(join(dir, "lock.json"), lockSource, { mode: 0o600, flag: "wx" });
			writeFileSync(join(dir, "review.json"), JSON.stringify(review), { mode: 0o600, flag: "wx", flush: true });
			rmSync(join(dir, "home"), { recursive: true, force: true });
			rmSync(join(dir, "cache"), { recursive: true, force: true });
			return review;
		} catch (error) {
			this.discardGroup([{ stage }]);
			throw error;
		}
	}

	#verify(dir: string, expectedRevision: string, stage?: string) {
		const review = readSchema(PluginPackageReview, JSON.parse(readFileSync(join(dir, "review.json"), "utf8")));
		const root = join(dir, review.source.kind === "git" ? "source" : "install");
		if (
			review.revision !== expectedRevision ||
			(stage !== undefined && review.stage !== stage) ||
			!validIdentity(review) ||
			sha256Hex(readFileSync(join(dir, "module.mjs"), "utf8")) !== review.moduleRevision ||
			sha256Hex(readFileSync(join(dir, "lock.json"), "utf8")) !== review.lockRevision ||
			filesRevision(root) !== review.filesRevision
		)
			throw new ModuleSourceChanged("The staged package changed. Stage it again and review the new revision.");
		return review;
	}

	/** Read the exact executable for owner review without evaluating it. */
	read(stage: string, revision: string) {
		const dir = this.#pending(stage);
		this.#verify(dir, revision, stage);
		return readFileSync(join(dir, "module.mjs"), "utf8");
	}

	/** Commit offers and their installed selections together. The publish callback must run synchronously under the host lock. */
	acceptGroup(
		reviews: readonly PluginPackageReview[],
		publish: (offers: readonly { review: PluginPackageReview; path: string }[]) => void,
	) {
		if (isAsyncFunction(publish)) throw new TypeError("Package selection must be synchronous.");
		const previous = new Set<string>();
		const offers = reviews.map(({ stage, revision }) => {
			const review = this.#verify(this.#pending(stage), revision, stage);
			if (previous.has(review.id) || existsSync(this.#accepted(review)))
				throw new Error("Duplicate package in review.");
			previous.add(review.id);
			return { review, path: join(this.#accepted(review), "module.mjs") };
		});
		const group = offers.map((o) => o.review);
		new PackageTransaction(this.#dir).run(group, () => {
			for (const review of group) this.#accept(review);
			const result: unknown = publish(offers);
			if (isPromise(result)) {
				void result.catch(() => warn("An asynchronous package publisher failed after rollback."));
				throw new TypeError("Package selection must be synchronous.");
			}
		});
		for (const review of group) this.#clean(review.id, review.revision);
	}

	/** Record trust in one complete reviewed package and return a standalone module offer. */
	accept(stage: string, revision: string) {
		const review = this.#verify(this.#pending(stage), revision, stage);
		const offer = this.#accept(review);
		this.#clean(review.id, review.revision);
		return offer;
	}

	#accept(review: PluginPackageReview) {
		const dir = this.#pending(review.stage);
		const accepted = this.#accepted(review);
		mkdirSync(resolve(accepted, ".."), { recursive: true, mode: 0o700 });
		renameSync(dir, accepted);
		try {
			writePointer(join(this.#dir, "offers", `${review.id}.json`), JSON.stringify(review));
		} catch (error) {
			renameSync(accepted, dir);
			throw error;
		}
		return { review, path: join(accepted, "module.mjs") };
	}

	#readOffer(file: string) {
		const saved = readSchema(PluginPackageReview, JSON.parse(readFileSync(join(this.#dir, "offers", file), "utf8")));
		if (file !== `${saved.id}.json` || !validIdentity(saved)) throw new Error("The saved package identity changed.");
		return saved;
	}

	/** Compare the complete pin and reviewed files, ignoring the fresh staging directory. */
	matchesOffer(review: PluginPackageReview) {
		if (!validIdentity(readSchema(PluginPackageReview, review)))
			throw new ModuleSourceChanged("Invalid package identity.");
		const file = `${review.id}.json`;
		if (!existsSync(join(this.#dir, "offers", file))) return false;
		const saved = this.#readOffer(file);
		if (reviewRevision({ ...review, stage: saved.stage }) !== saved.revision) return false;
		try {
			this.#verify(this.#accepted(saved), saved.revision);
			return true;
		} catch {
			// An independently verified fresh package can repair damaged files.
			return false;
		}
	}

	/** Reject a broken catalog. Hosts with independent installed copies can report and skip damaged package files. */
	list(onUnavailable?: (id: string, name: string, cause: unknown) => void) {
		const offers = join(this.#dir, "offers");
		if (!existsSync(offers)) return [];
		return readdirSync(offers)
			.filter((file) => /^[a-f0-9]{64}\.json$/.test(file))
			.flatMap((file) => {
				const saved = this.#readOffer(file);
				const dir = this.#accepted(saved);
				try {
					const review = this.#verify(dir, saved.revision);
					return [{ review, path: join(dir, "module.mjs") }];
				} catch (cause) {
					if (!onUnavailable) throw cause;
					onUnavailable(saved.id, saved.name, cause);
					return [];
				}
			});
	}

	#clean(id: string, keep?: string) {
		const root = join(this.#dir, "accepted", id);
		try {
			if (!existsSync(root)) return;
			for (const name of readdirSync(root)) {
				if (name !== keep && /^[a-f0-9]{64}$/.test(name))
					rmSync(join(root, name), { force: true, recursive: true });
			}
		} catch {
			warn("Could not clear an older package offer.");
		}
	}
	/** Stop offering a reviewed package. The caller owns the independent installed selection. */
	forget(id: string) {
		if (!/^[a-f0-9]{64}$/.test(id)) throw new TypeError("Invalid package id.");
		rmSync(join(this.#dir, "offers", `${id}.json`), { force: true });
		this.#clean(id);
	}
	/** Clear abandoned staging folders during startup under the host's exclusive directory lock. */
	clearPending() {
		new PackageTransaction(this.#dir).recover();
		rmSync(join(this.#dir, "pending"), { recursive: true, force: true });
	}

	/** Try every removal and report cleanup errors without masking the failure that caused the rollback. */
	discardGroup(stages: readonly Pick<PluginPackageReview, "stage">[]) {
		for (const { stage } of stages) {
			try {
				this.discard(stage);
			} catch (error) {
				process.emitWarning(`Could not remove staged plugin ${stage}: ${String(error)}`);
			}
		}
	}

	discard(stage: string) {
		rmSync(this.#pending(stage), { recursive: true, force: true });
	}
}
