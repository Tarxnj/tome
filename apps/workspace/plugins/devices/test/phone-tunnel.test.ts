import { withPhoneHost } from "./phone-host.js";
import { mkdtemp, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { startPhoneTunnel } from "../server/phone-tunnel.js";
import { createTomeServer } from "../../../src/http/http-server.js";
import { runCli } from "../../../cli.js";

it.skipIf(process.platform === "win32")(
	"only starts a requested phone tunnel and shuts it down without passing provider secrets",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-tunnel-"));
		const file = join(dir, "token with spaces");
		const record = join(dir, "record");
		let stop: (() => Promise<void>) | undefined;
		try {
			vi.stubEnv("TOME_TUNNEL_TOKEN_FILE", file);
			vi.stubEnv("TOME_PHONE_ORIGIN", "");
			await expect(runCli([])).rejects.toThrow("TOME_PHONE_ORIGIN");
			vi.stubEnv("TOME_PHONE_ORIGIN", "https://phone.example.test");
			vi.stubEnv("TOME_PHONE_PORT", "0");
			const host = join(dir, "host");
			const launch = () =>
				runCli(["--port", "0", "--data-dir", host, "--session-workers", "--without-apps", "voice"]);
			await expect(launch()).rejects.toThrow(/ENOENT/);
			await expect(launch()).rejects.toThrow(/ENOENT/);
			vi.stubEnv("PATH", dir);
			vi.stubEnv("MODEL_KEY", "should remain private");
			await writeFile(file, "secret");
			await chmod(file, 0o644);
			await expect(startPhoneTunnel(file)).rejects.toThrow("private token file");
			await chmod(file, 0o600);
			await expect(startPhoneTunnel(file)).rejects.toThrow(/ENOENT/);
			await writeFile(
				join(dir, "cloudflared"),
				`#!${process.execPath}
const fs = require("node:fs");
const path = ${JSON.stringify(record)};
process.on("SIGTERM", () => { fs.writeFileSync(path,"closed");process.exit(0); });
fs.writeFileSync(path,JSON.stringify({args:process.argv.slice(2),secret:process.env.MODEL_KEY}));
setInterval(()=>{},1000);`,
				{ mode: 0o700 },
			);
			stop = await startPhoneTunnel(file);
			await expect
				.poll(async () => readFile(record, "utf8").catch(() => ""))
				.toBe(JSON.stringify({ args: ["tunnel", "run", "--token-file", file] }));
			await stop();
			expect(await readFile(record, "utf8")).toBe("closed");
			await withPhoneHost(
				dir,
				{ TOME_TUNNEL_TOKEN_FILE: file, TOME_PHONE_ORIGIN: "https://phone.example.test" },
				async () => {
					await expect.poll(() => readFile(record, "utf8")).toContain("--token-file");
				},
			);
			expect(await readFile(record, "utf8")).toBe("closed");
		} finally {
			await stop?.();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.skipIf(process.platform === "win32")(
	"recovers the opted-in tunnel after a connector crash and stops its replacement",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-reconnect-"));
		const token = join(dir, "token");
		const events = join(dir, "events");
		let stop: (() => Promise<void>) | undefined;
		try {
			vi.stubEnv("PATH", dir);
			await writeFile(token, "private", { mode: 0o600 });
			await writeFile(
				join(dir, "cloudflared"),
				`#!${process.execPath}
const fs = require("node:fs");
const path = ${JSON.stringify(events)};
if (!fs.existsSync(path)) { fs.writeFileSync(path,"lost"); process.exit(1); }
process.on("SIGTERM", () => { fs.appendFileSync(path,",closed");process.exit(0); });
fs.appendFileSync(path,",ready");
setInterval(()=>{},1000);`,
				{ mode: 0o700 },
			);
			stop = await startPhoneTunnel(token);
			await expect.poll(() => readFile(events, "utf8").catch(() => ""), { timeout: 4000 }).toBe("lost,ready");
			await stop();
			expect(await readFile(events, "utf8")).toBe("lost,ready,closed");
		} finally {
			await stop?.();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.skipIf(process.platform === "win32")(
	"connects a temporary phone address only to the paired listener and stops the connector",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-temporary-"));
		const record = join(dir, "record");
		const app = () =>
			createTomeServer({ port: 0, dataDir: join(dir, "host"), temporaryPhoneEmail: "owner@example.org" });
		try {
			vi.stubEnv("PATH", dir);
			vi.stubEnv("MODEL_KEY", "private");
			vi.stubEnv("TOME_PHONE_EMAIL", "owner@example.org");
			vi.stubEnv("TOME_PHONE_ORIGIN", "https://already.test");
			vi.stubEnv("TOME_PHONE_PORT", "0");
			await expect(runCli(["--port", "0", "--data-dir", join(dir, "test")])).rejects.toThrow(/temporary/i);
			await expect(
				createTomeServer({ port: 0, dataDir: join(dir, "host"), temporaryPhoneEmail: "*@example.org" }),
			).rejects.toThrow(/email/i);
			await expect(app()).rejects.toThrow(/cloudflared/);
			const executable = join(dir, "cloudflared");
			await writeFile(
				executable,
				`#!${process.execPath}
 console.error("fake address https://other.trycloudflare.com.invalid/");
 process.exit(1)`,
				{ mode: 0o700 },
			);
			await expect(app()).rejects.toThrow(/cloudflared/);
			await writeFile(
				executable,
				`#!${process.execPath}
 const fs=require("node:fs");
 const file=${JSON.stringify(record)};
 process.on("SIGTERM",()=>{fs.writeFileSync(file,"closed");process.exit(0)});
 fs.writeFileSync(file,JSON.stringify({args:process.argv.slice(2),secret:process.env.MODEL_KEY}));
 console.error(" |  https://quick-address.trycloudflare.com   | ");
 setInterval(()=>{},1000);`,
			);
			const server = await app();
			try {
				const devices = await (
					await fetch(`${server.url}/api/devices`, { headers: { "x-tome-token": server.token } })
				).json();
				expect(devices).toMatchObject({ origin: "https://quick-address.trycloudflare.com", temporary: true });
				expect(server.phonePort).not.toBe(server.port);
				const address = `http://127.0.0.1:${server.phonePort}`;
				expect(JSON.parse(await readFile(record, "utf8"))).toEqual({
					args: ["tunnel", "--url", address, "--allowed-mail", "owner@example.org"],
				});
				expect((await fetch(`${address}/api/bootstrap`)).status).toBe(401);
			} finally {
				await server.close();
			}
			expect(await readFile(record, "utf8")).toBe("closed");
			await withPhoneHost(dir, { TOME_PHONE_EMAIL: "owner@example.org" }, async (url, headers) => {
				const devices = await (await fetch(`${url}/api/devices`, { headers })).json();
				expect(devices).toMatchObject({ origin: "https://quick-address.trycloudflare.com", temporary: true });
				expect(await readFile(record, "utf8")).toContain("--allowed-mail");
			});
			expect(await readFile(record, "utf8")).toBe("closed");
		} finally {
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);
