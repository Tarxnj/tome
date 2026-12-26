import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { backgroundCommand, backgroundEnabled } from "../server/background.js";

const execute = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFileSync: execute }));
vi.mock("../server/install.js", () => ({ installedAt: () => true, installPaths: () => ({ bin: "/tmp/tome" }) }));

it.skipIf(process.platform === "win32")(
	"registers and addresses the same macOS login service on restart, status and removal",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-mac-login-"));
		const user = process.getuid?.();
		const platform = Object.getOwnPropertyDescriptor(process, "platform");
		if (!platform) throw new Error("Missing platform");
		try {
			vi.stubEnv("HOME", dir);
			Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
			backgroundCommand(["enable"]);
			expect(backgroundEnabled()).toBe(true);
			for (const verb of ["restart", "status", "disable"]) backgroundCommand([verb]);
			expect(backgroundEnabled()).toBe(false);
			const domain = `gui/${user}`;
			const target = `${domain}/run.tome.host`;
			expect(execute.mock.calls.map(([cmd, args]) => [cmd, ...args])).toEqual([
				["launchctl", "bootstrap", domain, join(dir, "Library/LaunchAgents/run.tome.host.plist")],
				["launchctl", "kickstart", "-k", target],
				["launchctl", "print", target],
				["launchctl", "bootout", target],
			]);
		} finally {
			Object.defineProperty(process, "platform", platform);
			vi.unstubAllEnvs();
			await rm(dir, { force: true, recursive: true });
		}
	},
);
