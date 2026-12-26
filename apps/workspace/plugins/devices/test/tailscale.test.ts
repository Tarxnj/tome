import { withPhoneHost } from "./phone-host.js";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { TailscalePhone } from "../server/tailscale.js";
import { createTomeServer } from "../../../src/http/http-server.js";

async function fakeTailscale(dir: string) {
	await writeFile(
		join(dir, "tailscale"),
		`#!${process.execPath}
const fs=require("node:fs");
const args=process.argv.slice(2);
const here=${JSON.stringify(dir)};
const mode=()=>fs.readFileSync(here+"/mode","utf8");
const states={logout:"NeedsLogin",stopped:"Stopped",waiting:"NeedsMachineAuth",starting:"Starting",unknown:"NoState"};
if(mode()==="failed") process.exit(1);
if(mode()==="daemon"){console.error("failed to connect to local tailscaled; private-token");process.exit(1)}
if(args[0]==="serve" && (mode()==="read-denied" || (mode()==="serve-denied" && args[1]!=="status"))){
 console.error("Access denied: private-token\\nUse 'sudo tailscale set --operator=$USER' once.");process.exit(1);
}
if(mode()==="incomplete") console.log("{}");
else if(mode()==="badjson" && args[1]==="status") console.log("Serve unavailable");
else if(args[0]==="status") console.log(JSON.stringify({BackendState:states[mode()]??"Running",AuthURL:"https://login.tailscale.com/a/private-token",Self:{DNSName:mode()==="nodns"?"":mode()+".example.ts.net."}}));
else if(args[1]==="status")console.log(mode()==="nested"?'{"Foreground":{"other":{"TCP":{"443":{"HTTPS":true}}}}}':mode()==="funnel"?'{"AllowFunnel":{"home.example.ts.net:443":true}}':mode()==="busy"?'{"TCP":{"443":{"HTTPS":true}}}':'{}');
else if(mode()==="approve"||mode()==="unsafe") {
 console.error("Enable at https://login.tailscale.com/f/serve?node=nmExample123"+(mode()==="unsafe"?"&next=private":""));
 setInterval(()=>{},500);
} else {
 fs.writeFileSync(here+"/args",JSON.stringify({args,secret:process.env.MODEL_KEY}));
 const route=mode()==="mini"?"\\n\\n|-- / proxy ":"/\\n|-- proxy ";
 console.log("Available within your tailnet:\\nhttps://"+mode()+".example.ts.net"+route+args.at(-1));
 setInterval(()=>{if(mode()==="lost")process.exit(1)},50);
}`,
		{ mode: 0o700 },
	);
	return (value: string) => writeFile(join(dir, "mode"), value);
}

it.skipIf(process.platform === "win32")(
	"distinguishes Tailscale setup steps without starting Serve or returning a login URL",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-setup-"));
		const open = vi.fn(async () => 8181);
		const phone = new TailscalePhone(dir, open, async () => {});
		try {
			vi.stubEnv("PATH", dir);
			await phone.update({ enabled: true });
			expect(phone.settings).toMatchObject({ status: "unavailable", setup: "install" });
			const mode = await fakeTailscale(dir);
			for (const [state, setup] of [
				["logout", "login"],
				["stopped", "stopped"],
				["waiting", "device"],
				["starting", "starting"],
				["daemon", "service"],
				["read-denied", "operator"],
			] as const) {
				await mode(state);
				await phone.update({ enabled: true });
				expect(phone.settings).toMatchObject({ status: "unavailable", setup });
				expect(phone.settings).not.toHaveProperty("saved");
				expect(JSON.stringify(phone.settings)).not.toContain("private-token");
			}
			for (const [state, guidance] of [
				["failed", /start Tailscale/i],
				["badjson", /Tailscale Serve/],
				["incomplete", /could not check Tailscale/i],
				["unknown", /check the Tailscale connection/i],
			] as const) {
				await mode(state);
				await phone.update({ enabled: true });
				expect(phone.settings).toEqual({ status: "unavailable", message: expect.stringMatching(guidance) });
				expect(JSON.stringify(phone.settings)).not.toContain("private-token");
			}
			expect(open).not.toHaveBeenCalled();
		} finally {
			await phone.close();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.skipIf(process.platform === "win32")(
	"accepts the private Serve address when the CLI prints the root path on its own line",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-serve-root-"));
		const phone = new TailscalePhone(
			dir,
			async () => 8181,
			async () => {},
		);
		try {
			vi.stubEnv("PATH", dir);
			const mode = await fakeTailscale(dir);
			await mode("mini");
			await phone.update({ enabled: true });
			expect(phone.settings).toMatchObject({ status: "connected" });
		} finally {
			await phone.close();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.skipIf(process.platform === "win32")("connects a CLI host after Tailscale Serve approval", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-serve-cli-"));
	try {
		const mode = await fakeTailscale(dir);
		await mode("approve");
		await withPhoneHost(dir, {}, async (url, headers) => {
			const connect = async () => {
				const response = await fetch(`${url}/api/devices/tailscale`, {
					method: "POST",
					headers,
					body: JSON.stringify({ enabled: true }),
				});
				expect(response.ok).toBe(true);
				return (await fetch(`${url}/api/devices`, { headers })).json();
			};
			expect(await connect()).toMatchObject({
				tailscale: {
					status: "unavailable",
					approvalUrl: "https://login.tailscale.com/f/serve?node=nmExample123",
				},
			});
			await mode("home");
			expect(await connect()).toMatchObject({ tailscale: { status: "connected", sharing: false } });
		});
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it.skipIf(process.platform === "win32")(
	"offers Tailscale first, serves only the paired listener, and remembers the choice",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-serve-"));
		const run = () => createTomeServer({ port: 0, dataDir: join(dir, "host") });
		let host = await run();
		const settings = async () =>
			(await fetch(`${host.url}/api/devices`, { headers: { "x-tome-token": host.token } })).json();
		const change = (enabled: boolean) =>
			fetch(`${host.url}/api/devices/tailscale`, {
				method: "POST",
				headers: { "x-tome-token": host.token },
				body: JSON.stringify({ enabled }),
			});
		const code = () =>
			fetch(`${host.url}/api/devices/pair`, { method: "POST", headers: { "x-tome-token": host.token } });
		const argsFile = join(dir, "args");
		try {
			vi.stubEnv("PATH", dir);
			vi.stubEnv("MODEL_KEY", "do not pass");
			expect((await settings()).tailscale).toEqual({ status: "off" });
			expect(host.phonePort).toBeUndefined();
			expect((await code()).status).toBe(409);
			expect((await change(true)).ok).toBe(true);
			expect((await settings()).tailscale.message).toMatch(/install/i);
			const mode = await fakeTailscale(dir);
			await mode("logout");
			await change(true);
			expect((await settings()).tailscale.message).toMatch(/sign in/i);
			await mode("serve-denied");
			await change(true);
			const denied = (await settings()).tailscale;
			expect(denied).toMatchObject({ status: "unavailable", setup: "operator" });
			expect(JSON.stringify(denied)).not.toContain("private-token");
			expect(host.phonePort).toBeUndefined();
			expect((await code()).status).toBe(409);
			await mode("approve");
			await change(true);
			expect((await settings()).tailscale).toMatchObject({
				status: "unavailable",
				approvalUrl: "https://login.tailscale.com/f/serve?node=nmExample123",
			});
			expect(host.phonePort).toBeUndefined();
			await mode("unsafe");
			await change(true);
			expect((await settings()).tailscale).not.toHaveProperty("approvalUrl");
			expect(JSON.stringify(await settings())).not.toContain("private");
			await mode("nodns");
			await change(true);
			expect((await settings()).tailscale.message).toContain("MagicDNS");
			for (const state of ["busy", "funnel", "nested"]) {
				await mode(state);
				await change(true);
				expect((await settings()).tailscale.message).toMatch(/443/);
				expect(host.phonePort).toBeUndefined();
			}
			await mode("home");
			const config = join(dir, "host", "tailscale.json");
			await writeFile(config, '{"origin":null}');
			await change(true);
			expect((await settings()).tailscale.message).toMatch(/Disconnect and set up/);
			await change(false);
			await Promise.all([change(true), change(true)]);
			const origin = "https://home.example.ts.net";
			expect(await settings()).toMatchObject({ origin, tailscale: { status: "connected" } });
			const endpoint = `http://127.0.0.1:${host.phonePort}`;
			expect(host.phonePort).not.toBe(host.port);
			expect(JSON.parse(await readFile(argsFile, "utf8"))).toEqual({ args: ["serve", "--https=443", endpoint] });
			expect((await fetch(`${endpoint}/api/bootstrap`)).status).toBe(401);
			const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
			const guestSettings = () =>
				fetch(`${host.url}/api/channels/${chat.id}/sharing`, { headers: { "x-tome-token": host.token } });
			const guests = (sharing: boolean) =>
				fetch(`${host.url}/api/devices/tailscale`, {
					method: "POST",
					headers: { "x-tome-token": host.token },
					body: JSON.stringify({ sharing }),
				});
			expect((await guestSettings()).status).toBe(404);
			expect((await guests(true)).status).toBe(200);
			expect((await guestSettings()).status).toBe(200);
			const invitation = await fetch(`${host.url}/api/channels/${chat.id}/sharing`, {
				method: "POST",
				headers: { "x-tome-token": host.token },
				body: JSON.stringify({ name: "Guest", role: "viewer" }),
			});
			expect(invitation.status).toBe(201);
			const link = new URL((await invitation.json()).url);
			expect(link.origin).toBe(origin);
			const guestUrl = () => `http://127.0.0.1:${host.phonePort}/api${link.pathname}`;
			const joinGuest = () =>
				fetch(`${guestUrl()}/join`, {
					method: "POST",
					headers: { origin },
					body: JSON.stringify({ token: link.hash.slice(1) }),
				});
			const joined = await joinGuest();
			expect(joined.status).toBe(200);
			expect((await joinGuest()).status).toBe(401);
			const guestHeaders = { origin, cookie: joined.headers.get("set-cookie")?.split(";")[0] ?? "" };
			const readGuest = () => fetch(guestUrl(), { headers: guestHeaders });
			expect((await readGuest()).status).toBe(200);
			expect((await fetch(`${endpoint}/api/bootstrap`, { headers: guestHeaders })).status).toBe(401);
			const pairing = await (await code()).json();
			const paired = await fetch(`${endpoint}/pair`, {
				method: "POST",
				headers: { origin },
				body: new URLSearchParams({ code: pairing.code, name: "iPhone" }),
				redirect: "manual",
			});
			expect(paired.status).toBe(303);
			const cookie = paired.headers.get("set-cookie")?.split(";")[0] ?? "";
			expect(
				(
					await fetch(`${endpoint}/api/devices/tailscale`, {
						method: "POST",
						headers: { origin, cookie },
						body: JSON.stringify({ enabled: false }),
					})
				).status,
			).toBe(403);
			await host.close();
			host = await run();
			await expect.poll(async () => (await settings()).origin, { timeout: 5000 }).toBe(origin);
			expect((await settings()).devices).toHaveLength(1);
			expect((await guestSettings()).status).toBe(200);
			expect((await guests(false)).status).toBe(200);
			expect((await guestSettings()).status).toBe(404);
			expect((await readGuest()).ok).toBe(false);
			await guests(true);
			expect((await readGuest()).status).toBe(200);
			await mode("lost");
			await expect.poll(async () => (await settings()).origin, { timeout: 5000 }).toBeNull();
			expect((await code()).status).toBe(409);
			await mode("different");
			await change(true);
			expect((await settings()).tailscale.message).toMatch(/changed/i);
			await mode("home");
			await change(true);
			expect((await code()).status).toBe(201);
			await mode("logout");
			await change(true);
			expect(await settings()).toMatchObject({
				origin: null,
				pairingExpiresAt: null,
				tailscale: { status: "unavailable", setup: "login", saved: true },
			});
			expect(host.phonePort).toBeUndefined();
			await mode("home");
			await change(true);
			expect((await settings()).origin).toBe(origin);
			expect((await settings()).devices).toHaveLength(1);
			const session = () =>
				fetch(`http://127.0.0.1:${host.phonePort}/api/device-session`, { headers: { origin, cookie } });
			expect((await session()).status).toBe(200);
			const device = (await settings()).devices[0];
			const revoke = await fetch(`${host.url}/api/devices/${device.id}`, {
				method: "DELETE",
				headers: { "x-tome-token": host.token },
			});
			expect(revoke.ok).toBe(true);
			expect((await session()).status).toBe(401);
			await change(false);
			expect((await guests(true)).status).toBe(409);
			expect(host.phonePort).toBeUndefined();
			expect(await settings()).toMatchObject({ origin: null, pairingExpiresAt: null, tailscale: { status: "off" } });
			await host.close();
			host = await run();
			expect((await settings()).tailscale.status).toBe("off");
		} finally {
			await host.close();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it("leaves a configured phone origin alone", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-existing-"));
	const app = await createTomeServer({
		dataDir: dir,
		port: 0,
		phone: { origin: "https://phone.example.test", port: 0 },
	});
	try {
		const headers = { "x-tome-token": app.token };
		expect(
			(
				await fetch(`${app.url}/api/devices/tailscale`, {
					headers,
					method: "POST",
					body: JSON.stringify({ enabled: true }),
				})
			).status,
		).toBe(409);
		expect(await (await fetch(`${app.url}/api/devices`, { headers })).json()).toMatchObject({
			origin: "https://phone.example.test",
		});
	} finally {
		await app.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it.skipIf(process.platform === "win32")(
	"takes down the local phone listener if the private proxy never becomes ready",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-serve-timeout-"));
		const marker = join(dir, "ready");
		const stop = vi.fn(async () => {});
		const phone = new TailscalePhone(dir, async () => 4189, stop);
		try {
			await writeFile(
				join(dir, "tailscale"),
				`#!${process.execPath}
if(process.argv[2]==="status") console.log('{"BackendState":"Running","Self":{"DNSName":"mini.example.ts.net."}}');
else if(process.argv[3]==="status") console.log('{}');
else {
 console.log("Available within your tailnet:\\nhttps://mini.example.ts.net/\\n|-- proxy http://127.0.0.1:41890");
 require("node:fs").writeFileSync(${JSON.stringify(marker)},"waiting");setInterval(()=>{},1000);
}
`,
				{ mode: 0o700 },
			);
			vi.stubEnv("PATH", dir);
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			const started = phone.update({ enabled: true });
			await vi.waitFor(async () => expect(await readFile(marker, "utf8")).toBe("waiting"), { timeout: 5000 });
			await vi.advanceTimersByTimeAsync(10000);
			await started;
			expect(phone.settings).toMatchObject({
				status: "unavailable",
				message: expect.stringContaining("HTTPS and Serve"),
			});
			expect(stop).toHaveBeenCalledOnce();
		} finally {
			vi.useRealTimers();
			vi.unstubAllEnvs();
			await phone.close();
			await rm(dir, { recursive: true, force: true });
		}
	},
	15000,
);
