import { withPhoneHost } from "./phone-host.js";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { TailscalePhone } from "../server/tailscale.js";
import * as operator from "../server/tailscale-operator.js";
import { createTomeServer } from "../../../src/http/http-server.js";

async function fakeTailscale(dir: string) {
	await writeFile(
		join(dir, "tailscale"),
		`#!${process.execPath}
const fs=require("node:fs");
const args=process.argv.slice(2);
const here=${JSON.stringify(dir)};
const config=here+"/serve.json";
const mode=()=>fs.readFileSync(here+"/mode","utf8");
const states={logout:"NeedsLogin",stopped:"Stopped",waiting:"NeedsMachineAuth",starting:"Starting",unknown:"NoState"};
const hostname=mode()==="read-denied"?"mini":mode();
if(mode()==="failed") process.exit(1);
if(mode()==="daemon"){console.error("failed to connect to local tailscaled; private-token");process.exit(1)}
if(args[0]==="serve" && (mode()==="read-denied" || (mode()==="serve-denied" && args[1]!=="status"))){
 console.error("Access denied: private-token\\nUse 'sudo tailscale set --operator=$USER' once.");process.exit(1);
}
if ((mode()==="check" && args[0]==="status") || (mode()==="pending" && args[0]==="serve" && args[1]!=="status")) {
 fs.writeFileSync(here+"/checking","ready");
 setInterval(()=>{if(mode()==="exit")process.exit(0)},50);
}
else if(mode()==="incomplete") console.log("{}");
else if(mode()==="badjson" && args[1]==="status") console.log("Serve unavailable");
else if(args[0]==="status") console.log(JSON.stringify({BackendState:states[mode()]??"Running",AuthURL:"https://login.tailscale.com/a/private-token",Self:{DNSName:mode()==="nodns"?"":hostname+".example.ts.net."}}));
else if(args[1]==="status" && fs.existsSync(config))console.log(fs.readFileSync(config,"utf8"));
else if(args[1]==="status")console.log(mode()==="nested"?'{"Foreground":{"other":{"TCP":{"443":{"HTTPS":true}}}}}':mode()==="funnel"?'{"AllowFunnel":{"home.example.ts.net:443":true}}':mode()==="busy"?'{"TCP":{"443":{"HTTPS":true}}}':'{}');
else if(mode()==="approve"||mode()==="unsafe") {
 console.error("Enable at https://login.tailscale.com/f/serve?node=nmExample123"+(mode()==="unsafe"?"&next=private":""));
 setInterval(()=>{},500);
} else {
 fs.writeFileSync(here+"/args",JSON.stringify({args,secret:process.env.MODEL_KEY}));
 const site={Handlers:{"/":{Proxy:args.at(-1)}}};
 const server={TCP:{"443":{HTTPS:true}},Web:{[mode()+".example.ts.net:443"]:site}};
 fs.writeFileSync(config,JSON.stringify({Foreground:{session:server}}));
 process.on("SIGINT",()=>process.exit(0));
 process.on("exit",()=>fs.rmSync(config,{force:true}));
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

it.skipIf(process.platform !== "linux")(
	"requests operator access only on demand and resumes pairing after approval",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-operator-"));
		const setup = vi.spyOn(operator, "operatorSetup").mockResolvedValue("prompt");
		const request = vi.spyOn(operator, "requestOperator").mockResolvedValue("terminal");
		const open = vi.fn(async () => 8181);
		const phone = new TailscalePhone(dir, open, async () => {});
		try {
			vi.stubEnv("PATH", dir);
			const mode = await fakeTailscale(dir);
			const authorize = () => phone.update({ requestOperator: true });
			await expect(authorize()).rejects.toMatchObject({ status: 409 });
			await mode("read-denied");
			await phone.update({ enabled: true });
			expect(phone.settings).toMatchObject({ setup: "operator", linuxSetup: "prompt" });
			expect(request).not.toHaveBeenCalled();

			await authorize();
			expect(phone.settings).toMatchObject({ setup: "operator", linuxSetup: "terminal" });
			await expect(authorize()).rejects.toMatchObject({ status: 409 });
			expect(open).not.toHaveBeenCalled();
			expect(request).toHaveBeenCalledOnce();
			await phone.update({ enabled: true });
			request.mockImplementationOnce(async () => {
				await mode("mini");
				return "approved";
			});
			const first = authorize();
			const duplicate = authorize();
			await first;
			await expect(duplicate).rejects.toMatchObject({ status: 409 });
			expect(phone.settings).toEqual({ status: "connected", sharing: false });
			expect(open).toHaveBeenCalledExactlyOnceWith("https://mini.example.ts.net");
			expect(request).toHaveBeenCalledTimes(2);
			await phone.update({ enabled: false });
			await mode("read-denied");
			await phone.update({ enabled: true });
			request.mockImplementationOnce(
				(signal) =>
					new Promise((resolve) => {
						signal.addEventListener("abort", () => resolve(undefined), { once: true });
					}),
			);
			const pending = authorize();
			await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
			await phone.close();
			await pending;
			expect(open).toHaveBeenCalledOnce();
		} finally {
			await phone.close();
			setup.mockRestore();
			request.mockRestore();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.skipIf(process.platform === "win32")(
	"disconnect stops serving even if the saved address cannot be removed",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-storage-"));
		const file = join(dir, "tailscale.json");
		const stop = vi.fn(async () => {});
		const phone = new TailscalePhone(dir, async () => 8181, stop);
		try {
			vi.stubEnv("PATH", dir);
			const mode = await fakeTailscale(dir);
			await mode("mini");
			await phone.update({ enabled: true });
			expect(phone.settings.status).toBe("connected");
			await rm(file);
			await mkdir(file);
			await phone.update({ enabled: false });
			expect(stop).toHaveBeenCalledOnce();
			expect(phone.settings).toMatchObject({ status: "unavailable", setup: "disconnect" });
			await rm(file, { recursive: true });
			await phone.update({ enabled: false });
			expect(phone.settings).toEqual({ status: "off" });
		} finally {
			await phone.close();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.skipIf(process.platform === "win32")(
	"keeps the previous settings when another host saves during setup",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-storage-"));
		const file = join(dir, "tailscale.json");
		const stop = vi.fn(async () => {});
		const phone = new TailscalePhone(
			dir,
			async () => {
				await writeFile(file, '{"origin":"https://another.example.ts.net"}');
				return 8181;
			},
			stop,
		);
		try {
			vi.stubEnv("PATH", dir);
			const mode = await fakeTailscale(dir);
			await mode("mini");
			await phone.update({ enabled: true });
			expect(stop).toHaveBeenCalledOnce();
			expect(phone.settings).toMatchObject({
				status: "unavailable",
				message: expect.stringMatching(/could not save/i),
			});
			expect(JSON.stringify(phone.settings)).not.toContain(dir);
			expect(JSON.parse(await readFile(file, "utf8")).origin).toBe("https://another.example.ts.net");
		} finally {
			await phone.close();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.skipIf(process.platform === "win32")("reports listener cleanup failures without leaving setup busy", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-listener-"));
	const stop = vi.fn(async () => {}).mockRejectedValueOnce(new Error("private storage detail"));
	const phone = new TailscalePhone(dir, async () => 8181, stop);
	try {
		vi.stubEnv("PATH", dir);
		const mode = await fakeTailscale(dir);
		await mode("serve-denied");
		await phone.update({ enabled: true });
		expect(phone.settings).toMatchObject({ status: "unavailable", message: expect.stringMatching(/listener/i) });
		expect(JSON.stringify(phone.settings)).not.toContain("private storage detail");
		await mode("mini");
		await phone.update({ enabled: true });
		expect(phone.settings.status).toBe("connected");
	} finally {
		await phone.close();
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	}
});

it.skipIf(process.platform !== "linux")(
	"a queued retry cannot undo a disconnect during operator approval",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-retry-"));
		const setup = vi.spyOn(operator, "operatorSetup").mockResolvedValue("prompt");
		const prompt = Promise.withResolvers<void>();
		const dismiss = Promise.withResolvers<"terminal">();
		const request = vi.spyOn(operator, "requestOperator").mockImplementation(() => {
			prompt.resolve();
			return dismiss.promise;
		});
		const open = vi.fn(async () => 8181);
		const phone = new TailscalePhone(dir, open, async () => {});
		try {
			vi.stubEnv("PATH", dir);
			const mode = await fakeTailscale(dir);
			await mode("read-denied");
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			await writeFile(join(dir, "tailscale.json"), JSON.stringify({ origin: "https://previous.example.ts.net" }));
			await phone.update({ enabled: true });
			expect(phone.settings).toMatchObject({ message: expect.stringMatching(/address changed/), saved: true });
			expect(setup).not.toHaveBeenCalled();
			await writeFile(join(dir, "tailscale.json"), JSON.stringify({ origin: "https://mini.example.ts.net" }));
			await phone.update({ enabled: true });
			expect(phone.settings).toMatchObject({ setup: "operator", saved: true });
			const asking = phone.update({ requestOperator: true });
			await prompt.promise;
			await mode("mini");
			const disconnect = phone.update({ enabled: false });
			vi.advanceTimersByTime(30_000);
			vi.useRealTimers();
			dismiss.resolve("terminal");
			await Promise.all([asking, disconnect]);
			await expect(phone.update({ sharing: true })).rejects.toMatchObject({ status: 409 });
			expect(open).not.toHaveBeenCalled();
			expect(phone.settings).toEqual({ status: "off" });
			await expect(readFile(join(dir, "tailscale.json"))).rejects.toMatchObject({ code: "ENOENT" });
		} finally {
			dismiss.resolve("terminal");
			vi.useRealTimers();
			await phone.close();
			request.mockRestore();
			setup.mockRestore();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.skipIf(process.platform === "win32")("clears an interrupted pairing before reopening a phone listener", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-pairing-reset-"));
	const host = await createTomeServer({ port: 0, dataDir: join(dir, "host") });
	try {
		vi.stubEnv("PATH", dir);
		const mode = await fakeTailscale(dir);
		await mode("mini");
		const headers = { "x-tome-token": host.token };
		const endpoint = `${host.url}/api/devices`;
		const connect = (enabled: boolean) =>
			fetch(`${endpoint}/tailscale`, { method: "POST", headers, body: JSON.stringify({ enabled }) });
		await connect(true);
		expect((await fetch(`${endpoint}/pair`, { method: "POST", headers })).status).toBe(201);
		await host.db.sqlite.exec(
			"CREATE TEMP TRIGGER fail_clear BEFORE DELETE ON tome_app_pairing BEGIN SELECT RAISE(ABORT, 'test error'); END",
		);
		try {
			await connect(false);
			expect(host.phonePort).toBeUndefined();
			await connect(true);
			expect(host.phonePort).toBeUndefined();
		} finally {
			await host.db.sqlite.exec("DROP TRIGGER fail_clear");
		}
		await connect(true);
		expect(await (await fetch(endpoint, { headers })).json()).toMatchObject({
			pairingExpiresAt: null,
			tailscale: { status: "connected" },
		});
	} finally {
		await host.close();
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	}
});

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

it.skipIf(process.platform === "win32")(
	"checks that the active HTTPS route still points to the phone listener",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-serve-check-"));
		const stop = vi.fn(async () => {});
		const phone = new TailscalePhone(dir, async () => 8181, stop);
		try {
			vi.stubEnv("PATH", dir);
			const mode = await fakeTailscale(dir);
			await mode("mini");
			const check = () => phone.update({ enabled: true });
			const route = { Handlers: { "/": { Proxy: "http://127.0.0.1:8181" } } };
			const https = { "443": { HTTPS: true } };
			for (const config of [
				{},
				{ TCP: https, Web: { "other.example.ts.net:443": route } },
				{
					TCP: https,
					Web: { "mini.example.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:8080" } } } },
				},
				{ TCP: { "443": { HTTPS: false } }, Web: { "mini.example.ts.net:443": route } },
			]) {
				await check();
				await check();
				expect(phone.settings).toMatchObject({ status: "connected" });
				await writeFile(join(dir, "serve.json"), JSON.stringify(config));
				await check();
				expect(phone.settings).toMatchObject({
					status: "unavailable",
					saved: true,
					message: expect.stringMatching(/route/i),
				});
			}
			expect(stop).toHaveBeenCalledTimes(4);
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
			if (process.platform === "linux") expect(denied.linuxSetup).toBe("terminal");
			else expect(denied.linuxSetup).toBeUndefined();
			const requestOperator = (body: object) =>
				fetch(`${host.url}/api/devices/tailscale`, {
					method: "POST",
					headers: { "x-tome-token": host.token },
					body: JSON.stringify(body),
				});
			expect((await requestOperator({ requestOperator: true })).status).toBe(409);
			if (process.platform === "linux") {
				const status = await new Promise((resolve, reject) => {
					const req = request(`${host.url}/api/devices/tailscale`, {
						method: "POST",
						localAddress: "127.0.0.2",
						headers: { "x-tome-token": host.token, "x-forwarded-for": "127.0.0.1" },
					});
					req.on("error", reject);
					req.on("response", (res) => {
						res.resume();
						resolve(res.statusCode);
					});
					req.end(JSON.stringify({ requestOperator: true }));
				});
				expect(status).toBe(403);
			}
			expect((await requestOperator({ requestOperator: true, enabled: true })).status).toBe(400);
			expect((await requestOperator({ requestOperator: true, username: "other" })).status).toBe(400);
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
			for (const invalid of ['{"origin":null}', "private-token"]) {
				await writeFile(config, invalid);
				await change(true);
				expect((await settings()).tailscale.message).toBe("Disconnect and set up Tailscale again.");
			}
			await change(false);
			await change(true);
			const stale = await (await code()).json();
			expect(stale.code).toBeTruthy();
			await writeFile(join(dir, "serve.json"), "{}");
			await change(true);
			expect(await settings()).toMatchObject({
				origin: null,
				pairingExpiresAt: null,
				tailscale: { status: "unavailable", saved: true },
			});
			expect(host.phonePort).toBeUndefined();
			expect((await code()).status).toBe(409);
			await Promise.all([change(true), change(true)]);
			const origin = "https://home.example.ts.net";
			expect(await settings()).toMatchObject({ origin, tailscale: { status: "connected" } });
			const endpoint = `http://127.0.0.1:${host.phonePort}`;
			const stalePairing = await fetch(`${endpoint}/pair`, {
				method: "POST",
				headers: { origin },
				body: new URLSearchParams({ code: stale.code, name: "Old phone" }),
				redirect: "manual",
			});
			expect(stalePairing.status).toBe(401);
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
			for (const action of [{ enabled: false }, { requestOperator: true }]) {
				const response = await fetch(`${endpoint}/api/devices/tailscale`, {
					method: "POST",
					headers: { origin, cookie },
					body: JSON.stringify(action),
				});
				expect(response.status).toBe(403);
			}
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
	"does not start or remember a private route if the host closes as the listener opens",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-pairing-"));
		let closing: Promise<void> | undefined;
		const phone = new TailscalePhone(
			dir,
			async () => {
				closing = phone.close();
				return 4189;
			},
			async () => {},
		);
		try {
			const mode = await fakeTailscale(dir);
			vi.stubEnv("PATH", dir);
			await mode("mini");
			await phone.update({ enabled: true });
			expect(closing).toBeDefined();
			await closing;
			for (const file of ["args", "tailscale.json"])
				await expect(readFile(join(dir, file))).rejects.toMatchObject({ code: "ENOENT" });
		} finally {
			await phone.close();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.skipIf(process.platform === "win32").each(["check", "pending"])(
	"closes during a stalled Tailscale %s without waiting for the CLI timeout",
	async (step) => {
		const dir = await mkdtemp(join(tmpdir(), "tome-pairing-"));
		const mode = await fakeTailscale(dir);
		const phone = new TailscalePhone(
			dir,
			async () => 4189,
			async () => {},
		);
		try {
			vi.stubEnv("PATH", dir);
			await mode(step);
			const starting = phone.update({ enabled: true });
			await vi.waitFor(async () => expect(await readFile(join(dir, "checking"), "utf8")).toBe("ready"), {
				timeout: 5000,
			});
			const closed = vi.fn();
			const stopping = phone.close().then(closed);
			await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce(), { timeout: 2500 });
			await Promise.all([starting, stopping]);
			await expect(readFile(join(dir, "tailscale.json"))).rejects.toMatchObject({ code: "ENOENT" });
		} finally {
			await mode("exit");
			await phone.close();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
	15000,
);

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
