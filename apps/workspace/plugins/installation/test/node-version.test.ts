import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { requireSupportedNode } from "../server/node-version.ts";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));

function runAs(version: string, entry: string, ...args: string[]) {
	const preload = `Object.defineProperty(process.versions, "node", {value: ${JSON.stringify(version)}});`;
	const options = {
		cwd: root,
		encoding: "utf8" as const,
		env: { ...process.env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(preload)}` },
	};
	return entry.endsWith(".sh")
		? spawnSync("sh", [entry, ...args], options)
		: spawnSync(process.execPath, [entry, ...args], options);
}

const cli = "apps/workspace/server/dist/cli.js";

it.each(["22.18.0", "26.0.0", "26.13.1", "26.15.0", "26.15.1-rc.1"])(
	"refuses Node %s before starting the host",
	(version) => {
		const result = runAs(version, cli, "--version");
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("26.15.1");
	},
);

it.each(["22.19.0", "24.20.0", "26.15.1", "26.16.0"])("allows Node %s", (version) => {
	const result = runAs(version, cli, "--version");
	expect(result.stderr).not.toContain("requires Node");
	expect(result.status).toBe(0);
});

it("checks Node before opening the store from the installed command", () => {
	const result = runAs("26.15.0", "apps/workspace/bin/tome.mjs", "store", "--help");
	expect(result.status).toBe(1);
	expect(result.stderr).toContain("26.15.1");
});

it.skipIf(process.platform === "win32")("checks Node before the network installer parses options or downloads", () => {
	for (const version of ["22.18.0", "26.0.0", "26.15.0", "26.15.1-rc.1"]) {
		const result = runAs(version, "scripts/install.sh", "--invalid");
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("26.15.1");
	}
	for (const version of ["22.19.0", "24.20.0", "26.15.1", "26.16.0"]) {
		expect(runAs(version, "scripts/install.sh", "--invalid").stderr).toContain("Usage:");
	}
});

it("checks the running Node at the installer boundary", () => {
	const descriptor = Object.getOwnPropertyDescriptor(process.versions, "node");
	if (!descriptor) throw new Error("Node version is unavailable");
	try {
		Object.defineProperty(process.versions, "node", { ...descriptor, value: "26.15.0" });
		expect(requireSupportedNode).toThrow("Node 26 requires 26.15.1");
	} finally {
		Object.defineProperty(process.versions, "node", descriptor);
	}
	expect(requireSupportedNode).not.toThrow();
});
