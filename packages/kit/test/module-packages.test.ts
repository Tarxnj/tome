import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { join, delimiter } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { expect, it, vi } from "vitest";
import { ModulePackages, ModuleSource, ModuleSourceChanged } from "@tome/kit/plugins/node";
import { packageDirectory, packageRegistry, packageRepository } from "./support/package-fixtures.ts";

it("pins a registry package and transitive dependencies without running code or lifecycle scripts", async () => {
	const data = await packageDirectory();
	const marker = join(data, "executed");
	const secret = "fixture-secret-must-not-leave-host";
	vi.stubEnv("NPM_TOKEN", secret);
	vi.stubEnv("NODE_OPTIONS", `--require ${join(data, "missing-startup-hook.cjs")}`);
	const { registry, authorization } = await packageRegistry([
		{
			name: "fixture-dependency",
			version: "1.2.3",
			files: { "index.js": 'module.exports = require("node:path").basename("pinned dependency");' },
			scripts: { install: `node -e 'require("fs").writeFileSync(${JSON.stringify(marker)},"dependency")'` },
		},
		{
			name: "fixture-plugin",
			version: "1.0.0",
			tome: { apiVersion: 1, entry: "plugin.mjs" },
			dependencies: { "fixture-dependency": "^1.2.0" },
			files: {
				"plugin.mjs": `import value from "fixture-dependency"; import {writeFileSync} from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "import"); export default {name:"fixture-plugin", value};`,
			},
			scripts: { preinstall: "exit 1", install: "exit 1", postinstall: "exit 1", prepare: "exit 1" },
		},
	]);
	const packages = new ModulePackages(data);
	try {
		const review = await packages.stage({ kind: "npm", name: "fixture-plugin", version: "1.0.0", registry });
		expect(review.dependencies).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "fixture-plugin",
					version: "1.0.0",
					integrity: expect.stringMatching(/^sha512-/),
				}),
				expect.objectContaining({
					name: "fixture-dependency",
					version: "1.2.3",
					integrity: expect.stringMatching(/^sha512-/),
				}),
			]),
		);
		expect(review.skippedScripts).toContainEqual({
			package: "fixture-plugin",
			names: ["install", "postinstall", "preinstall", "prepare"],
		});
		expect(packages.list()).toEqual([]);
		expect(existsSync(marker)).toBe(false);
		expect(packages.read(review.stage, review.revision)).toContain("pinned dependency");
		expect(existsSync(marker)).toBe(false);
		expect(() => packages.accept(review.stage, "0".repeat(64))).toThrow(ModuleSourceChanged);
		const accepted = packages.accept(review.stage, review.revision);
		expect(existsSync(marker)).toBe(false);
		expect(packages.list()).toEqual([accepted]);
		const url = JSON.stringify(pathToFileURL(accepted.path).href);
		const loaded = execFileSync(
			process.execPath,
			["--input-type=module", "-e", `console.log((await import(${url})).default.value)`],
			{ env: { ...process.env, NODE_OPTIONS: "" }, encoding: "utf8" },
		);
		expect(loaded.trim()).toBe("pinned dependency");
		expect(existsSync(marker)).toBe(true);
		expect(authorization.every((value) => value === undefined)).toBe(true);
	} finally {
		vi.unstubAllEnvs();
	}
});

it("stages the exact Git commit, ignores repository npm configuration and never runs hooks", async () => {
	const data = await packageDirectory();
	const marker = join(data, "hook-ran");
	const fixture = await packageRepository({
		manifest: { scripts: { prepare: "exit 1", preinstall: "exit 1" } },
		extra: { ".npmrc": `ignore-scripts=false\nregistry=http://127.0.0.1:1\nscript-shell=${marker}\n` },
	});
	mkdirSync(join(fixture.repo, ".git", "hooks"), { recursive: true });
	writeFileSync(join(fixture.repo, ".git", "hooks", "post-checkout"), `#!/bin/sh\ntouch '${marker}'\n`, {
		mode: 0o700,
		flag: "w",
	});
	const packages = new ModulePackages(data);
	const review = await packages.stage({ kind: "git", repository: fixture.repo, commit: fixture.commit });
	expect(review.source).toEqual({ kind: "git", repository: fixture.repo, commit: fixture.commit });
	expect(review.skippedScripts).toEqual([{ package: "fixture-plugin", names: ["preinstall", "prepare"] }]);
	expect(existsSync(marker)).toBe(false);
	packages.accept(review.stage, review.revision);
	expect(packages.list()).toHaveLength(1);
	expect(existsSync(marker)).toBe(false);
});

it("keeps accepted offers when a later stage fails and refuses changed reviewed files", async () => {
	const fixture = await packageRepository();
	const data = await packageDirectory();
	const packages = new ModulePackages(data);
	const source = { kind: "git", repository: fixture.repo, commit: fixture.commit } as const;
	const first = await packages.stage(source);
	expect(packages.matchesOffer(first)).toBe(false);
	expect(() => packages.matchesOffer({ ...first, name: "not-the-same" })).toThrow(ModuleSourceChanged);
	const accepted = packages.accept(first.stage, first.revision);
	expect(packages.matchesOffer(first)).toBe(true);
	await expect(packages.stage({ ...source, commit: "1".repeat(40) })).rejects.toThrow(/could not stage/);
	expect(packages.list()).toEqual([accepted]);
	const next = await packages.stage(source);
	writeFileSync(
		join(data, "modules", "packages", "pending", next.stage, "source", "plugin.mjs"),
		'throw Error("changed")',
	);
	expect(() => packages.accept(next.stage, next.revision)).toThrow(ModuleSourceChanged);
	expect(packages.list()).toEqual([accepted]);
	writeFileSync(accepted.path, "unexpected");
	expect(packages.matchesOffer(first)).toBe(false);
	expect(() => packages.list()).toThrow(ModuleSourceChanged);
	const warn = vi.fn();
	expect(packages.list(warn)).toEqual([]);
	expect(warn).toHaveBeenCalledWith(first.id, first.name, expect.any(ModuleSourceChanged));
	packages.discard(next.stage);
	expect(existsSync(join(data, "modules", "packages", "pending", next.stage))).toBe(false);
});

it("rejects unpinned dependencies, outside imports and unsupported source requests", async () => {
	const fixture = await packageRepository({ source: 'import value from "../outside.mjs"; export default value;' });
	await import("node:fs/promises").then(({ writeFile }) =>
		writeFile(join(fixture.root, "outside.mjs"), "export default 1"),
	);
	const packages = new ModulePackages(await packageDirectory());
	const source = { kind: "git", repository: fixture.repo, commit: fixture.commit } as const;
	await expect(packages.stage(source)).rejects.toThrow();
	for (const invalid of [
		{ kind: "npm", name: "fixture-plugin", version: "latest" },
		{ kind: "npm", name: "fixture-plugin", version: "1.0.0", registry: "https://user:token@registry.example" },
		{ kind: "git", repository: "ext::sh -c evil", commit: fixture.commit },
	])
		await expect(packages.stage(invalid)).rejects.toThrow();
});

it("keeps a host SDK import portable and resolves it only for the installed entry", async () => {
	const data = await packageDirectory();
	const sdk = join(data, "sdk.mjs");
	writeFileSync(sdk, 'export const describe = (name) => "plugin:" + name;');
	const { repo, commit } = await packageRepository({
		source: 'import {describe} from "@example/app/v1"; export default describe("demo");',
	});
	const source = { kind: "git", repository: repo, commit };
	const packages = new ModulePackages(data, { imports: { "@example/app/v1": sdk } });
	const review = await packages.stage(source);
	const code = packages.read(review.stage, review.revision);
	expect(code).toContain("@example/app/v1");
	expect(code).not.toContain(sdk);
	const { path } = packages.accept(review.stage, review.revision);
	const { loadModule }: typeof import("../src/host/watch-modules.ts") = createRequire(import.meta.url)(
		"../src/host/watch-modules.ts",
	);
	const load = (entry: string) => loadModule(entry, (_, mod) => mod.default, { cacheBust: false });
	await expect(packages.load(path, load)).resolves.toBe("plugin:demo");
	const other = join(data, "unrelated.mjs");
	writeFileSync(other, code);
	await expect(load(other)).rejects.toThrow();
	await expect(new ModulePackages(data).stage(source)).rejects.toThrow(/@example\/app\/v1/);
});

it("limits package SDK aliases to exact names and static ES imports", async () => {
	const data = await packageDirectory();
	const sdk = join(data, "sdk.mjs");
	for (const key of ["./local.mjs", "node:fs", "path", "@example/app/*", "../pkg", "app/../pkg"]) {
		expect(() => new ModulePackages(data, { imports: { [key]: sdk } })).toThrow(/import/);
	}
	const packages = new ModulePackages(data, { imports: { "app-sdk": sdk } });
	for (const entry of ['import("app-sdk")', 'require("app-sdk")', 'import("app-sdk/unlisted")']) {
		const { repo, commit } = await packageRepository({ source: `export default () => ${entry};` });
		await expect(packages.stage({ kind: "git", repository: repo, commit })).rejects.toThrow(/app-sdk/);
	}
});

it("pins a moving Git branch and an annotated tag to the reviewed commit", async () => {
	const data = await packageDirectory();
	const { repo, commit, git } = await packageRepository();
	await git(["branch", "releases/été"]);
	await git(["tag", "-a", "v1.0.0", "-m", "first version"]);
	const packages = new ModulePackages(data);
	const source = { kind: "git", repository: repo };
	const first = await packages.stage({ ...source, branch: "releases/été" });
	expect(first.source).toEqual({ ...source, commit });
	expect(first.ref).toEqual({ kind: "branch", name: "releases/été" });
	const before = packages.read(first.stage, first.revision);
	writeFileSync(join(repo, "plugin.mjs"), 'export default {name:"second"};');
	await git(["commit", "-am", "next version"]);
	await git(["branch", "-f", "releases/été"]);
	const accepted = packages.accept(first.stage, first.revision);
	expect(new ModulePackages(data).list()).toEqual([accepted]);
	const tag = await packages.stage({ ...source, tag: "v1.0.0" });
	expect(tag.ref).toEqual({ kind: "tag", name: "v1.0.0" });
	expect(tag.source).toEqual(first.source);
	expect(tag.lockRevision).toBe(first.lockRevision);
	expect(packages.read(tag.stage, tag.revision)).toBe(before);
	const changed = await packages.stage({ ...source, branch: "releases/été" });
	const pinned = await packages.stage({ ...source, commit });
	expect([tag.id, pinned.id, changed.id]).toEqual([first.id, first.id, first.id]);
	expect(changed.source).toEqual({ ...source, commit: (await git(["rev-parse", "HEAD"])).stdout.trim() });
	expect(packages.read(changed.stage, changed.revision)).toContain("second");
	expect(packages.matchesOffer(changed)).toBe(false);
	writeFileSync(join(data, "modules", "packages", "pending", changed.stage, "lock.json"), "{}");
	expect(() => packages.accept(changed.stage, changed.revision)).toThrow(ModuleSourceChanged);
	expect(packages.list()).toEqual([accepted]);
	for (const invalid of [
		{ commit, branch: "main" },
		{ branch: "--all" },
		{ branch: "*" },
		{ tag: "x..y" },
		{ tag: "missing" },
	])
		await expect(packages.stage({ ...source, ...invalid })).rejects.toThrow();
});

function member(name: string, requires?: object[]) {
	return {
		[`plugins/${name}/package.json`]: JSON.stringify({
			name,
			version: "2.1.0",
			tome: { apiVersion: 1, entry: "./main.ts", requires },
			scripts: { install: "exit 1" },
		}),
		[`plugins/${name}/main.ts`]: `export default {name:"${name}"};`,
	};
}

it("keeps independent offers and one lock for named members of a Git collection", async () => {
	const { repo, commit } = await packageRepository({
		manifest: { tome: { apiVersion: 1, plugins: { notes: "plugins/notes", calendar: "plugins/calendar" } } },
		extra: { ...member("notes"), ...member("calendar") },
	});
	const source = { kind: "git", repository: repo, commit };
	const data = await packageDirectory();
	const packages = new ModulePackages(data);
	await expect(packages.stage(source)).rejects.toThrow(/notes.*calendar|calendar.*notes/);
	await expect(packages.stage({ ...source, plugin: "other" })).rejects.toThrow(/notes/);
	const notes = await packages.stage({ ...source, plugin: "notes" });
	const calendar = await packages.stage({ ...source, plugin: "calendar" });
	expect(notes.id).not.toBe(calendar.id);
	expect(notes.lockRevision).toBe(calendar.lockRevision);
	expect(notes).toMatchObject({ name: "notes", version: "2.1.0", entry: "plugins/notes/main.ts" });
	expect(notes.skippedScripts).toContainEqual({ package: "notes", names: ["install"] });
	expect(packages.read(notes.stage, notes.revision)).not.toContain("calendar");
	const saved = packages.accept(notes.stage, notes.revision);
	packages.accept(calendar.stage, calendar.revision);
	expect(new ModulePackages(data).list()).toHaveLength(2);
	packages.forget(calendar.id);
	expect(packages.list()).toEqual([saved]);
});

it("pins siblings together, reuses a compatible installation and resolves sources before downloads", async () => {
	const shared = { name: "calendar", source: { kind: "sibling", plugin: "calendar" }, minimumVersion: "2.0.0" };
	const external = {
		name: "external",
		source: { kind: "git", repository: "https://github.com/example/demo", commit: "1".repeat(40) },
	};
	const { repo, commit } = await packageRepository({
		manifest: {
			tome: {
				apiVersion: 1,
				plugins: { notes: "plugins/notes", calendar: "plugins/calendar", external: "plugins/external" },
			},
		},
		extra: {
			...member("notes", [shared]),
			...member("calendar"),
			...member("external", [
				external,
				{
					name: "other",
					source: { kind: "npm", name: "other", version: "1.0.0", registry: "https://registry.npmjs.org" },
				},
			]),
		},
	});
	const source = { kind: "git", repository: repo, commit, plugin: "notes" };
	const packages = new ModulePackages(await packageDirectory());
	expect((await packages.stageGroup(source, { installed: () => "2.1.0" })).map((r) => r.name)).toEqual(["notes"]);
	const group = await packages.stageGroup(source, { installed: () => "2.0.0-beta" });
	expect(group.map((r) => r.source)).toEqual([{ ...source, plugin: "calendar" }, source]);
	const externalReview = await packages.stage({ ...source, plugin: "external" });
	expect(externalReview.requiredPlugins).toMatchObject([
		external,
		{ name: "other", source: { registry: "https://registry.npmjs.org/" } },
	]);
});

it("reviews a named npm plugin with the collection's pinned dependencies", async () => {
	const { registry } = await packageRegistry([
		{
			name: "fixture-summary",
			version: "1.2.3",
			files: { "index.js": 'module.exports = "locked summary";' },
			scripts: { prepare: "exit 1", install: "exit 1" },
		},
		{
			name: "fixture-collection",
			version: "1.2.0",
			tome: { apiVersion: 1, plugins: { notes: "plugins/notes" } },
			dependencies: { "fixture-summary": "^1.0.0" },
			files: {
				...member("notes"),
				"plugins/notes/main.ts": 'import text from "fixture-summary"; export default { name: "notes",text };',
			},
		},
	]);
	const packages = new ModulePackages(await packageDirectory());
	const review = await packages.stage({
		kind: "npm",
		registry,
		name: "fixture-collection",
		version: "1.2.0",
		plugin: "notes",
	});
	expect(review).toMatchObject({
		name: "notes",
		version: "2.1.0",
		source: { name: "fixture-collection", plugin: "notes" },
	});
	expect(review.dependencies).toContainEqual(
		expect.objectContaining({ name: "fixture-collection", version: "1.2.0" }),
	);
	expect(review.dependencies).toContainEqual(expect.objectContaining({ name: "fixture-summary", version: "1.2.3" }));
	expect(packages.read(review.stage, review.revision)).toContain("locked summary");
});

it("refuses undeclared, overlapping and outside package directories", async () => {
	const packages = new ModulePackages(await packageDirectory());
	const standalone = await packageRepository();
	await expect(
		packages.stage({ kind: "git", repository: standalone.repo, commit: standalone.commit, plugin: "extra" }),
	).rejects.toThrow();
	for (const other of [
		"../outside",
		"/tmp",
		"plugins/notes",
		"plugins/notes/other",
		"plugins/../notes",
		"node_modules/demo",
	]) {
		const { repo, commit } = await packageRepository({
			manifest: { tome: { apiVersion: 1, plugins: { notes: "plugins/notes", other } } },
			extra: member("notes"),
		});
		await expect(packages.stage({ kind: "git", repository: repo, commit, plugin: "notes" })).rejects.toThrow(
			/director/i,
		);
	}
});

it("identifies a missing collection member before preparing dependencies", async () => {
	const { repo, commit } = await packageRepository({
		manifest: { tome: { apiVersion: 1, plugins: { notes: "plugins/notes" } } },
		extra: { ...member("notes"), "package-lock.json": "{}" },
	});
	const source = { kind: "git", repository: repo, commit };
	const packages = new ModulePackages(await packageDirectory());
	await expect(packages.stage(source)).rejects.toThrow(/Select a plugin.*notes/);
	await expect(packages.stage({ ...source, plugin: "notes" })).rejects.toThrow(/lockfileVersion|packages/i);
	expect(packages.list()).toEqual([]);
});

it("leaves a retryable review when publishing its offer fails", async () => {
	const data = await packageDirectory();
	const base = join(data, "modules", "packages");
	const packages = new ModulePackages(data);
	const { repo, commit } = await packageRepository();
	const repository = pathToFileURL(repo).href;
	const source = { kind: "git", repository, commit };
	await expect(packages.stage({ ...source, repository: `${repository}?tag=next` })).rejects.toThrow(/options/);
	const stage = await packages.stage(source);
	const offers = join(base, "offers");
	writeFileSync(offers, "occupied");
	expect(() => packages.accept(stage.stage, stage.revision)).toThrow();
	rmSync(offers);
	expect(packages.read(stage.stage, stage.revision)).toContain("fixture-plugin");
	const accepted = packages.accept(stage.stage, stage.revision);
	expect(await packages.load(accepted.path, async (path) => path)).toBe(accepted.path);
	const replacement = await packages.stage(source);
	packages.clearPending();
	expect(() => packages.read(replacement.stage, replacement.revision)).toThrow();
	const restored = new ModulePackages(data);
	expect(restored.list()).toEqual([accepted]);
	const wrongId = "9".repeat(64);
	renameSync(join(offers, `${stage.id}.json`), join(offers, `${wrongId}.json`));
	expect(() => restored.list()).toThrow(/identity/);
	const unavailable = vi.fn();
	expect(() => restored.list(unavailable)).toThrow(/identity/);
	expect(unavailable).not.toHaveBeenCalled();
	restored.forget(wrongId);
	restored.forget(stage.id);
	expect(restored.list()).toEqual([]);
	expect(existsSync(accepted.path)).toBe(false);
});

it("checks the stage binding even after an entire review directory moves", async () => {
	const data = await packageDirectory();
	const packages = new ModulePackages(data);
	const { repo, commit } = await packageRepository();
	const { stage, revision } = await packages.stage({ kind: "git", repository: repo, commit });
	const changed = "8".repeat(36);
	const pending = join(data, "modules", "packages", "pending");
	renameSync(join(pending, stage), join(pending, changed));
	expect(() => packages.accept(changed, revision)).toThrow(ModuleSourceChanged);
	expect(() => packages.read(changed, revision)).toThrow(ModuleSourceChanged);
	expect(() => packages.discard("pending")).toThrow(/stage/);
	expect(() => packages.forget("missing")).toThrow(/id/);
	expect(packages.list()).toEqual([]);
});

it.each([
	[{ version: "latest" }, /exact version/],
	[{ workspaces: ["packages/*"] }, /workspaces/],
	[{ tome: undefined }, /tome.entry/],
	[{ tome: { apiVersion: 1, entry: "./README.md" } }, /JavaScript or TypeScript/],
	[{ tome: { apiVersion: 1, entry: "../index.js" } }, /inside the plugin/],
] as const)("rejects an unstageable Git package %o before running npm", async (manifest, error) => {
	const packages = new ModulePackages(await packageDirectory());
	const { repo, commit } = await packageRepository({ manifest });
	await expect(packages.stage({ kind: "git", repository: repo, commit })).rejects.toThrow(error);
	expect(packages.list()).toEqual([]);
});

it.each([
	[".gitmodules", /without submodules/],
	["node_modules/a/index.js", /committed node_modules/],
] as const)("skips dependency installation if Git contains %s", async (path, error) => {
	const { repo, commit } = await packageRepository({ extra: { [path]: "" } });
	const packages = new ModulePackages(await packageDirectory());
	await expect(packages.stage({ kind: "git", repository: repo, commit })).rejects.toThrow(error);
});

it("rejects a registry tarball with the wrong version", async () => {
	const { registry } = await packageRegistry([
		{
			name: "fixture-plugin",
			version: "1.0.0",
			files: { "package.json": JSON.stringify({ name: "fixture-plugin", version: "2.0.0" }) },
		},
	]);
	const packages = new ModulePackages(await packageDirectory());
	await expect(
		packages.stage({ kind: "npm", registry: registry.slice(0, -1), name: "fixture-plugin", version: "1.0.0" }),
	).rejects.toThrow(/requested name and version/);
	expect(packages.list()).toEqual([]);
});

it("checks the package tree again after compilation and drops rejected stages", async () => {
	const data = await packageDirectory();
	const packages = new ModulePackages(data);
	const { repo, commit } = await packageRepository();
	const source = { kind: "git", repository: repo, commit };
	const compile = ModuleSource.prototype.read;
	const compiler = vi
		.spyOn(ModuleSource.prototype, "read")
		.mockImplementationOnce(async function (this: ModuleSource) {
			const result = await compile.call(this);
			writeFileSync(join(this.path, "..", "asset.txt"), "updated");
			return result;
		})
		.mockResolvedValueOnce({ source: "•".repeat(3 * 1024 * 1024), build: undefined });
	try {
		await expect(packages.stage(source)).rejects.toThrow(ModuleSourceChanged);
		await expect(packages.stage(source)).rejects.toThrow(/8 MiB/);
		expect(packages.list()).toEqual([]);
	} finally {
		compiler.mockRestore();
	}
});

it("reports cleanup failures when forgetting an old revision", async () => {
	const data = await packageDirectory();
	const folder = join(data, "modules", "packages");
	const packages = new ModulePackages(data);
	const id = "1".repeat(64);
	mkdirSync(join(folder, "accepted"), { recursive: true });
	writeFileSync(join(folder, "accepted", id), "not a folder");
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		packages.forget(id);
		expect(warning).toHaveBeenCalledWith(expect.stringMatching(/older package/));
		expect(packages.list()).toEqual([]);
	} finally {
		warning.mockRestore();
	}
});

it.skipIf(process.platform === "win32")(
	"bundles installed Git dependencies but refuses a registry lock for a different version before installing",
	async () => {
		const data = await packageDirectory();
		const pin = {
			version: "1.2.3",
			integrity: "sha512-fixture",
			resolved: "https://registry.npmjs.org/helper/-/helper-1.2.3.tgz",
		};
		const lock = { lockfileVersion: 3, packages: { "node_modules/helper": pin } };
		const { repo, commit } = await packageRepository({
			source: 'import text from "helper"; export default { name:"fixture-plugin", text };',
			manifest: { dependencies: { helper: "^1.0.0" } },
			extra: { "package-lock.json": JSON.stringify(lock) },
		});
		// Stand in for npm's on-disk output without contacting the public registry.
		writeFileSync(
			join(data, "npm"),
			`#!/usr/bin/env node
const fs=require("node:fs");
if(!process.argv.includes("--ignore-scripts")) process.exit(1);
if (process.argv[2]==="install") {
 fs.writeFileSync("package-lock.json",${JSON.stringify(JSON.stringify(lock))});
} else {
 if(process.argv[2]!=="ci"||fs.existsSync("plugin.mjs"))process.exit(2);
 fs.mkdirSync("node_modules/helper",{recursive:true});
 fs.writeFileSync("node_modules/helper/package.json",JSON.stringify({name:"helper", version:"1.2.3"}));
 fs.writeFileSync("node_modules/helper/index.js",'module.exports="from staged install";');
}
`,
			{ mode: 0o700 },
		);
		vi.stubEnv("PATH", `${data}:${process.env.PATH}`);
		try {
			const packages = new ModulePackages(data);
			const review = await packages.stage({ kind: "git", repository: repo, commit });
			expect(review.dependencies).toMatchObject([{ name: "helper", version: "1.2.3" }]);
			expect(packages.read(review.stage, review.revision)).toContain("from staged install");
			await expect(packages.stage({ kind: "npm", name: "helper", version: "1.2.4" })).rejects.toThrow(
				"exact requested version",
			);
			expect(packages.list()).toEqual([]);
		} finally {
			vi.unstubAllEnvs();
		}
	},
);

it.skipIf(process.platform === "win32")(
	"uses npm from the Windows host when the desktop bundles only Node",
	async () => {
		const data = await packageDirectory();
		const bin = join(data, "Program Files", "nodejs");
		const cli = join(bin, "node_modules", "npm", "bin");
		const log = join(data, "invocation");
		const runtime = join(data, "node.exe");
		symlinkSync(process.execPath, runtime);
		mkdirSync(cli, { recursive: true });
		writeFileSync(join(bin, "npm.cmd"), "exit 1");
		writeFileSync(
			join(cli, "npm-cli.js"),
			'const fs = require("node:fs"); fs.writeFileSync(' +
				JSON.stringify(log) +
				', process.argv.slice(2).join("\\n")); process.exit(1)',
		);
		vi.stubEnv("PATH", ["relative", bin].join(delimiter));
		vi.stubEnv("SystemRoot", data);
		vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" }, execPath: { value: runtime } }));
		try {
			const packages = new ModulePackages(data);
			const source = {
				kind: "npm",
				name: "fixture",
				version: "1.2.3",
				registry: "http://127.0.0.1:1/staging",
			} as const;
			await expect(packages.stage(source)).rejects.toThrow("npm could not stage");
			expect(readFileSync(log, "utf8").split("\n")).toEqual(
				expect.arrayContaining([
					"install",
					"--package-lock-only",
					"--registry=http://127.0.0.1:1/staging/",
					"--ignore-scripts",
				]),
			);
			renameSync(join(bin, "node_modules"), join(data, "node_modules"));
			rmSync(log);
			vi.stubEnv("PATH", undefined);
			await expect(packages.stage(source)).rejects.toThrow("npm could not stage");
			expect(existsSync(log)).toBe(true);
			rmSync(join(data, "node_modules"), { recursive: true });
			await expect(packages.stage(source)).rejects.toThrow("Install npm");
			expect(packages.list()).toEqual([]);
		} finally {
			vi.unstubAllGlobals();
			vi.unstubAllEnvs();
		}
	},
);
