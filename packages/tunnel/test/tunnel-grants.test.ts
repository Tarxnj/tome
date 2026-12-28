import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	connectRelay,
	grantHost,
	inviteHost,
	machineNetwork,
	readGrant,
	registeredHosts,
	revokeHost,
} from "@tome/tunnel";
import { relayCommand } from "@tome/tunnel/cli";

const origin = "https://studio.example";
let root: string;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "relay-grant-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("keeps bearer tokens off the gateway and never overwrites a host file", () => {
	const dir = join(root, "gateway"),
		file = join(root, "host.json");
	expect(registeredHosts(dir)).toEqual([]);
	grantHost(dir, origin, file, 8443);
	const grant = readGrant(file);
	expect(grant).toMatchObject({ origin, control: 8443 });
	expect(grant.token).toHaveLength(43);
	expect(readFileSync(join(dir, "studio.example.grant"), "utf8")).not.toContain(grant.token);
	expect(() => grantHost(dir, "https://second.example", file, 8443)).toThrow();
	expect(registeredHosts(dir)).toEqual(["studio.example"]);
	expect(readGrant(file)).toEqual(grant);
	revokeHost(dir, origin);
	expect(registeredHosts(dir)).toEqual([]);
});

it("rejects invalid grants and ports before opening a connection", () => {
	const file = join(root, "host.json");
	expect(() => grantHost(root, origin, file, 0)).toThrow();
	expect(() => inviteHost(root, "https://studio.example/path", "https://relay.example")).toThrow();
	expect(existsSync(file)).toBe(false);
	grantHost(root, origin, file, 8443);
	const grant = readGrant(file);
	expect(() => connectRelay({ grant, port: 0 })).toThrow(/port/i);
	expect(() => machineNetwork({ ...grant, machine: "https://gateway.example:1234" })).toThrow(/gateway/i);
	expect(() => machineNetwork({ ...grant, machine: "https://gateway.example:8443", token: "bad" })).toThrow(/grant/i);
	expect(() => connectRelay({ grant: { ...grant, token: "invalid" }, port: 4189 })).toThrow();
	for (const invalid of [
		{ ...grant, token: "invalid" },
		{ ...grant, control: 65536 },
		{ ...grant, machine: "https://relay.example:4567" },
		{ ...grant, gateway: "http://relay.example" },
		{ ...grant, gateway: "https://relay.example:4567" },
		{ ...grant, extra: 1 },
	]) {
		writeFileSync(file, JSON.stringify(invalid));
		expect(() => readGrant(file)).toThrow();
	}
	writeFileSync(file, "malformed private data");
	expect(() => readGrant(file)).toThrow("Invalid relay grant.");
	writeFileSync(file, JSON.stringify(grant));
	if (process.platform !== "win32") {
		chmodSync(file, 0o644);
		expect(() => readGrant(file)).toThrow(/private/);
	}
});

it("keeps the standalone commands independent of the app and omits credentials from listings", async () => {
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const file = join(root, "host.json");
	const gateway = "https://gateway.example:8443";
	vi.stubEnv("TOME_RELAY_DIR", root);
	vi.stubEnv("TOME_RELAY_PASSTHROUGH", undefined);
	vi.stubEnv("TOME_RELAY_CONTROL_PORT", "8443");
	vi.stubEnv("TOME_RELAY_CERT", undefined);
	try {
		await relayCommand(["--help"]);
		expect(log).toHaveBeenCalledWith(expect.stringMatching(/^tome-tunnel serve /));
		await expect(relayCommand(["serve"])).rejects.toThrow(/CERT/);
		await expect(relayCommand(["invite", origin, gateway])).rejects.toThrow(/PASSTHROUGH/);
		await relayCommand(["grant", origin, file]);
		await relayCommand(["list"]);
		expect(log).toHaveBeenLastCalledWith("studio.example");
		expect(JSON.stringify(log.mock.calls)).not.toContain(readGrant(file).token);
		await relayCommand(["revoke", origin]);
		vi.stubEnv("TOME_RELAY_PASSTHROUGH", "studio.example");
		await expect(relayCommand(["grant", origin, file])).rejects.toThrow("tome-tunnel invite");
		await relayCommand(["invite", origin, gateway]);
		expect(log).toHaveBeenLastCalledWith(expect.stringContaining(`${gateway}/enroll#`));
		await relayCommand(["list"]);
		expect(log).toHaveBeenLastCalledWith("studio.example");
		await expect(relayCommand(["revoke"])).rejects.toThrow("Use tome-tunnel");
	} finally {
		log.mockRestore();
		vi.unstubAllEnvs();
	}
});

it("issues group invitations and binds a machine grant to the intended gateway", async () => {
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const file = join(root, "machine.json");
	const gateway = "https://gateway.example:8443";
	const machine = ["machine", "studio", origin, gateway, file];
	try {
		vi.stubEnv("TOME_RELAY_DIR", root);
		vi.stubEnv("TOME_RELAY_DOMAIN", "example.test");
		vi.stubEnv("TOME_RELAY_CONTROL_PORT", "8443");
		vi.stubEnv("TOME_RELAY_PORT", "4443");
		vi.stubEnv("TOME_RELAY_PASSTHROUGH", "studio.example");
		await expect(relayCommand(machine)).rejects.toThrow(/trusted gateway/);
		vi.stubEnv("TOME_RELAY_PASSTHROUGH", undefined);
		await expect(relayCommand(["link", "studio", "-bad"])).rejects.toThrow(/machine name/);
		vi.stubEnv("TOME_RELAY_PORT", undefined);
		vi.stubEnv("TOME_RELAY_DOMAIN", "example.test/path");
		await expect(relayCommand(["link", "studio", "desk"])).rejects.toThrow(/bare DNS domain/);
		vi.stubEnv("TOME_RELAY_DOMAIN", "example.test");
		vi.stubEnv("TOME_RELAY_PORT", "4443");
		await expect(relayCommand(["machine", "two words", origin, gateway, file])).rejects.toThrow(/group name/);
		await relayCommand(["link", "studio", "desk"]);
		const link = new URL(String(log.mock.calls.at(-1)?.[0]));
		expect(link.origin + link.pathname).toBe("https://desk.example.test:8443/join");
		expect(new URLSearchParams(link.hash.slice(1)).get("origin")).toBe("https://desk.example.test:4443");
		await relayCommand(machine);
		expect(log).toHaveBeenLastCalledWith(expect.stringContaining("grant access"));
		expect(readGrant(file)).toMatchObject({ origin, control: 8443, machine: "https://gateway.example:8443" });
		expect(registeredHosts(root).sort()).toEqual(["desk.example.test", "studio.example"]);
	} finally {
		log.mockRestore();
		vi.unstubAllEnvs();
	}
});

it("accepts implicit HTTPS control ports and separates personal and machine grants", () => {
	const file = join(root, "member.json");
	const gateway = "https://gateway.test";
	expect(() => inviteHost(root, origin, gateway, Date.now(), "not a group")).toThrow(/group name/);
	grantHost(root, origin, file, 443, { group: "studio", gateway });
	const { machine, ...personal } = readGrant(file);
	expect(machine).toBe(gateway);
	expect(() => machineNetwork(personal)).toThrow(/machine grant/);
	writeFileSync(file, JSON.stringify({ ...personal, gateway }));
	expect(readGrant(file).control).toBe(443);
});
