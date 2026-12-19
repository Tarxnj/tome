import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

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
		const bin = join(dir, "tailscale");
		try {
			vi.stubEnv("PATH", dir);
			vi.stubEnv("MODEL_KEY", "do not pass");
			expect((await settings()).tailscale).toEqual({ status: "off" });
			expect(host.phonePort).toBeUndefined();
			expect((await code()).status).toBe(409);
			expect((await change(true)).ok).toBe(true);
			expect((await settings()).tailscale.message).toMatch(/install/i);
			await writeFile(
				bin,
				`#!${process.execPath}
const fs=require("node:fs");
const args=process.argv.slice(2);
const here=${JSON.stringify(dir)};
const mode=()=>fs.readFileSync(here+"/mode","utf8");
if(args[0]==="status") console.log(JSON.stringify({BackendState:mode()==="logout"?"NeedsLogin":"Running",Self:{DNSName:mode()+".example.ts.net."}}));
else if(args[1]==="status")console.log(mode()==="funnel"?'{"AllowFunnel":{"home.example.ts.net:443":true}}':mode()==="busy"?'{"TCP":{"443":{"HTTPS":true}}}':'{}');
else if(mode()==="approve"||mode()==="unsafe") {
 console.error("Enable at https://login.tailscale.com/f/serve?node=nmExample123"+(mode()==="unsafe"?"&next=private":""));
 setInterval(()=>{},500);
} else {
 fs.writeFileSync(here+"/args",JSON.stringify({args,secret:process.env.MODEL_KEY}));
 console.log("Available within your tailnet:\\nhttps://"+mode()+".example.ts.net/\\n|-- proxy "+args.at(-1));
 setInterval(()=>{if(mode()==="lost")process.exit(1)},50);
}`,
			);
			await chmod(bin, 0o700);
			const mode = (value: string) => writeFile(join(dir, "mode"), value);
			await mode("logout");
			await change(true);
			expect((await settings()).tailscale.message).toMatch(/sign in/i);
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
			for (const state of ["busy", "funnel"]) {
				await mode(state);
				await change(true);
				expect((await settings()).tailscale.message).toMatch(/443/);
				expect(host.phonePort).toBeUndefined();
			}
			await mode("home");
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
			await expect.poll(async () => (await settings()).origin).toBe(origin);
			expect((await settings()).devices).toHaveLength(1);
			expect((await guestSettings()).status).toBe(200);
			expect((await guests(false)).status).toBe(200);
			expect((await guestSettings()).status).toBe(404);
			expect((await readGuest()).ok).toBe(false);
			await guests(true);
			expect((await readGuest()).status).toBe(200);
			await mode("lost");
			await expect.poll(async () => (await settings()).origin).toBeNull();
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
				tailscale: { status: "unavailable" },
			});
			expect(host.phonePort).toBeUndefined();
			await mode("home");
			await change(true);
			expect((await settings()).origin).toBe(origin);
			expect((await settings()).devices).toHaveLength(1);
			await change(false);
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
	18000,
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
