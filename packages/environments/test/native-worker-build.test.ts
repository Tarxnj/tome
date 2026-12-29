import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";

it.skipIf(process.platform === "win32")(
	"skips missing and old optional compilers but surfaces actual worker build failures",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-worker-build-"));
		onTestFinished(() => rm(dir, { recursive: true, force: true }));
		const script = join(dir, "scripts/build-native.mjs");
		for (const name of ["scripts", "native", "dist/native"]) await mkdir(join(dir, name), { recursive: true });
		await copyFile(new URL("../scripts/build-native.mjs", import.meta.url), script);
		const manifest = join(dir, "dist/native/manifest.json");
		const build = (...args: string[]) =>
			spawnSync(process.execPath, [script, "--host", ...args], { env: { PATH: dir }, encoding: "utf8" });
		const compiler = (version: string) =>
			writeFile(
				join(dir, "go"),
				`#!/bin/sh
if [ "$1" = version ]; then echo "go version go${version} linux/amd64"; exit 0; fi
echo "compiler failed" >&2
exit 1
`,
				{ mode: 0o700 },
			);
		await writeFile(manifest, "outdated");
		expect(build("--optional").status).toBe(0);
		expect(existsSync(manifest)).toBe(false);
		await mkdir(join(dir, "dist/native"), { recursive: true });
		await compiler("1.23.12");
		await writeFile(manifest, "outdated");
		const skipped = build("--optional");
		expect(skipped.status, skipped.stderr).toBe(0);
		expect(skipped.stdout).toContain("Go 1.24");
		expect(existsSync(manifest)).toBe(false);
		expect(build().stderr).toContain("Go 1.24");
		await compiler("1.24.0");
		const failed = build("--optional");
		expect(failed.status).not.toBe(0);
		expect(failed.stderr).toContain("compiler failed");
	},
);

it.skipIf(process.platform === "win32")(
	"publishes a complete worker set or leaves the last successful build in place",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-worker-switch-"));
		onTestFinished(() => rm(dir, { recursive: true, force: true }));
		const script = join(dir, "scripts/build-native.mjs");
		for (const name of ["scripts", "native"]) await mkdir(join(dir, name));
		await copyFile(new URL("../scripts/build-native.mjs", import.meta.url), script);
		const output = join(dir, "dist/native");
		const build = (revision: string, ...args: string[]) =>
			spawnSync(process.execPath, [script, ...args], { env: { PATH: dir, revision }, encoding: "utf8" });
		await writeFile(
			join(dir, "go"),
			`#!/bin/sh
if [ "$1" = version ]; then echo "go version go1.24.0 linux/amd64"; exit; fi
if [ "$revision" = incomplete ] && [ "$GOOS" = windows ]; then exit 1; fi
while [ "$#" -gt 0 ]; do
 if [ "$1" = -o ]; then printf '%s' "$revision" >"$2"; exit; fi
 shift
done
exit 1
`,
			{ mode: 0o700 },
		);
		const states = async () =>
			Promise.all(
				(await readdir(output)).sort().map(async (file) => [file, await readFile(join(output, file), "utf8")]),
			);
		const all = build("release");
		expect(all.status, all.stderr).toBe(0);
		const first = await states();
		expect(first).toHaveLength(8);
		expect(build("incomplete").status).not.toBe(0);
		expect(await states()).toEqual(first);
		const local = build("local", "--host");
		expect(local.status, local.stderr).toBe(0);
		expect(await readdir(output)).toHaveLength(2);
		expect(await readdir(join(dir, "dist"))).toEqual(["native"]);
	},
);
