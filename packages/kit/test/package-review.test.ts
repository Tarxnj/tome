import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dependencyLock, filesRevision, skippedScripts } from "../src/host/package-review.ts";
import { packageDirectory } from "./support/package-fixtures.ts";

const pkg = "node_modules/@sample/words";
const pin = {
	version: "1.2.3",
	integrity: `sha512-${Buffer.alloc(64, 3).toString("base64")}`,
	resolved: "https://registry.npmjs.org/@sample/words/-/words-1.2.3.tgz",
};
const lock = (packages: Record<string, unknown>) => JSON.stringify({ lockfileVersion: 3, packages });

it("lists bundled packages under the archive they actually came from, including nested bundles", () => {
	const child = `${pkg}/node_modules/sub`;
	const graph = dependencyLock(
		lock({
			[pkg]: pin,
			[child]: { version: "1.0.0", inBundle: true },
			[`${child}/node_modules/data`]: { version: "0.1.2", inBundle: true, optional: true, name: "renamed" },
		}),
	);
	expect(graph.dependencies.map(({ name, integrity, optional }) => [name, integrity, optional])).toEqual([
		["@sample/words", pin.integrity, false],
		["sub", pin.integrity, false],
		["renamed", pin.integrity, true],
	]);
});

it.each([
	["linked", pkg, { link: true }, /local links/],
	["unversioned", pkg, { version: undefined }, /exact version/],
	["range", pkg, { version: "^1.1.1" }, /exact version/],
	["weak pin", pkg, { integrity: "sha1-abc=" }, /SHA-256/],
	["unbound bundle", `${pkg}/node_modules/sub`, { inBundle: true, integrity: undefined }, /SHA-256/],
	["missing archive", pkg, { resolved: undefined }, /archive/],
	["unrelated registry", pkg, { resolved: "https://other.example/file.tgz" }, /selected registry/],
	["workspace", "local/modules", {}, /workspaces/],
	["invalid path", "node_modules/..", {}, /paths/],
] as const)("rejects a lock with %s", (_, path, change, error) => {
	expect(() => dependencyLock(lock({ [path]: { ...pin, ...change } }))).toThrow(error);
});

it("stops before installing a dependency graph larger than the review limit", () => {
	const many = Object.fromEntries(Array.from({ length: 4001 }, (_, i) => [`node_modules/p${i}`, pin]));
	expect(() => dependencyLock(lock(many))).toThrow(/4,000/);
});

it("omits missing optional packages from the script list without dropping their pin", async () => {
	const dir = await packageDirectory();
	writeFileSync(
		join(dir, "package.json"),
		JSON.stringify({ name: "root", version: "1.0.0", scripts: { prepare: "exit 1" } }),
	);
	const graph = dependencyLock(lock({ [pkg]: { ...pin, optional: true } }));
	expect(skippedScripts(dir, dir, graph.lock)).toEqual([{ package: "root", names: ["prepare"] }]);
	expect(graph.dependencies).toMatchObject([{ name: "@sample/words", optional: true }]);
});

it.skipIf(process.platform === "win32")(
	"tracks regular file links and refuses directory links in a staged package",
	async () => {
		const dir = await packageDirectory();
		mkdirSync(join(dir, "lib"));
		const file = join(dir, "lib", "run");
		writeFileSync(file, "go");
		const before = filesRevision(dir);
		symlinkSync("lib/run", join(dir, "run"));
		expect(filesRevision(dir)).not.toBe(before);
		symlinkSync("lib", join(dir, "alias"));
		expect(() => filesRevision(dir)).toThrow(/point to files/);
	},
);

it.skipIf(process.platform === "win32")("rejects a named pipe without waiting for a writer", async () => {
	const dir = await packageDirectory();
	execFileSync("mkfifo", [join(dir, "pipe")]);
	expect(() => filesRevision(dir)).toThrow(/directories, files/);
});

it("counts logical file length before reading staged content", async () => {
	const dir = await packageDirectory();
	const path = join(dir, "large");
	writeFileSync(path, "");
	truncateSync(path, 128 * 1024 * 1024 + 1);
	expect(() => filesRevision(dir)).toThrow(/128 MiB/);
});
