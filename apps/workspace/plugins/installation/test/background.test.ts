import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { serviceDefinition } from "../server/background.js";
import { runCli } from "../../../cli.js";

it("passes only selected settings and keeps host paths literal", async () => {
	const settings = {
		TOME_PHONE_ORIGIN: "https://my.example",
		TOME_RELAY_FILE: "/path with spaces/%u & $HOME",
		TOME_SQLITE_SYNCHRONOUS: "FULL",
		TOME_BACKUP_DIR: "/private/daily backups",
		TOME_POLICY_FILE: "/etc/tome/team policy.json",
		TOME_SHORTCUTS_FILE: "/etc/tome/keys.json",
		TOME_MACHINE_GATEWAY: "https://machines.example",
		TOME_WHISPER_MODEL: "/models/english tiny.bin",
		TOME_WHISPER_CLI: "/tools/whisper-cli",
		TOME_ESPEAK_CLI: "espeak-ng",
		TOME_TRANSCRIPTION_KEY: "private-voice-key",
		SECRET: "do-not-store",
	};
	const unit = serviceDefinition("linux", "/tmp/test user/tome", 4400, settings);
	expect(unit).toContain('"/tmp/test user/tome" --port 4400');
	expect(unit).toContain("%%u & $HOME");
	expect(unit).toContain("Restart=on-failure");
	expect(unit).not.toContain("do-not-store");
	const plist = serviceDefinition("darwin", "/tmp/work&host", 4401, settings);
	expect(plist).toContain("<string>/tmp/work&amp;host</string>");
	expect(plist).toContain("<string>4401</string>");
	expect(plist).not.toContain("do-not-store");
	for (const definition of [unit, plist]) {
		expect(definition).toContain("TOME_SQLITE_SYNCHRONOUS");
		expect(definition).toContain("FULL");
		expect(definition).toContain("/private/daily backups");
		expect(definition).toContain("TOME_POLICY_FILE");
		expect(definition).toContain("/etc/tome/team policy.json");
		expect(definition).toContain("TOME_SHORTCUTS_FILE");
		expect(definition).toContain("/etc/tome/keys.json");
		expect(definition).toContain("https://machines.example");
		expect(definition).toContain("/models/english tiny.bin");
		expect(definition).toContain("/tools/whisper-cli");
		expect(definition).toContain("espeak-ng");
		expect(definition).not.toContain("private-voice-key");
	}
	for (const platform of ["darwin", "linux"] as const) {
		const service = serviceDefinition(platform, "/bin/tome", 4188, {
			TOME_PHONE_ORIGIN: "https://desk.example",
			TOME_TUNNEL_TOKEN_FILE: "/private/connector.key",
			TOME_A2A_TOKEN: "keep-private",
		});
		expect(service).toContain("TOME_TUNNEL_TOKEN_FILE");
		expect(service).toContain("/private/connector.key");
		expect(service).not.toContain("keep-private");
		const guided = serviceDefinition(platform, "/bin/tome", 4188, {
			TOME_RELAY_GATEWAY: "https://gateway.example:8443",
			TOME_PHONE_ORIGIN: "https://desk.example",
		});
		expect(guided).toContain("https://gateway.example:8443");
	}
	expect(() => serviceDefinition("linux", "/tmp/a\n[Unit]", 4900, {})).toThrow();
	await expect(runCli(["background", "enable", "--no-lock"])).rejects.toThrow("Use tome background");
	await expect(runCli(["background", "enable", "--port", "0"])).rejects.toThrow("port");
	await expect(runCli(["background", "enable"])).rejects.toThrow(
		process.platform === "win32" ? "requires systemd or launchd" : "managed",
	);
});
it.skipIf(process.platform !== "linux" || !process.env.PATH?.includes("/usr/bin"))(
	"produces a valid systemd unit when the verifier is available",
	() => {
		if (existsSync("/usr/bin/systemd-analyze") === false) return;
		const temp = mkdtempSync(join(tmpdir(), "tome-unit-"));
		try {
			const path = join(temp, "tome-test.service");
			writeFileSync(path, serviceDefinition("linux", "/tmp/tome", 4188, {}));
			execFileSync("/usr/bin/systemd-analyze", ["--user", "verify", path], {
				env: { HOME: temp, XDG_RUNTIME_DIR: temp, PATH: "/usr/bin:/bin" },
			});
		} finally {
			rmSync(temp, { recursive: true, force: true });
		}
	},
);

it("marks the Linux service so opening a desktop does not start a second host", () => {
	const text = serviceDefinition("linux", "/bin/tome", 4188, { TOME_HOST_LAUNCH: "desktop" });
	expect(text).toContain("Environment=TOME_HOST_LAUNCH=service");
	expect(text).not.toContain("TOME_HOST_LAUNCH=desktop");
});

it.skipIf(process.platform !== "linux")("can stop the host without disabling the next login", async () => {
	const previous = process.env.XDG_CONFIG_HOME;
	const home = mkdtempSync(join(tmpdir(), "tome-login-"));
	process.env.XDG_CONFIG_HOME = home;
	try {
		const show = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await runCli(["background", "stop"]);
			expect(show).toHaveBeenCalledWith("Background service is disabled.");
		} finally {
			show.mockRestore();
		}
	} finally {
		if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
		else process.env.XDG_CONFIG_HOME = previous;
		rmSync(home, { recursive: true, force: true });
	}
});
