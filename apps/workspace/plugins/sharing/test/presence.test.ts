import { expectPresent } from "../../../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("tracks visible shared posts once per viewer across tabs, restarts, inactivity and revocation", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-presence-"));
	const origin = "https://presence.test";
	const start = () => createTomeServer({ dataDir, port: 0, devMode: true, phone: { port: 0, origin, sharing: true } });
	let host = await start();
	try {
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		const other = await host.runtime.createChannel({ agentId: "agent-tome" });
		const owner = (suffix = "", body?: unknown, channel = chat.id, method = body ? "POST" : "GET") =>
			fetch(`${host.url}/api/channels/${channel}/sharing${suffix}`, {
				method,
				headers: { "x-tome-token": host.token },
				body: JSON.stringify(body),
			});
		const invite = new URL((await (await owner("", { name: "Rae", role: "viewer" })).json()).url);
		const url = () => `http://127.0.0.1:${host.phonePort}/api${invite.pathname}`;
		const joined = await fetch(`${url()}/join`, {
			method: "POST",
			headers: { origin },
			body: JSON.stringify({ token: invite.hash.slice(1) }),
		});
		const cookie = expectPresent(expectPresent(joined.headers.get("set-cookie")).split(";")[0]);
		const visitor = (through: number, session = cookie) =>
			fetch(`${url()}/presence`, {
				method: "POST",
				headers: { origin, cookie: session },
				body: JSON.stringify({ through }),
			});
		const roster = async () => (await owner("/presence", { through: 0 })).json();
		const inspect = async () => (await owner("/presence")).json();
		const post = async (channel: string, nonce: string) => {
			await owner("/messages", { body: "Visible post", nonce }, channel);
			return (await (await owner("", undefined, channel)).json()).posts.at(-1).id;
		};
		const first = await post(chat.id, "post-00000000000001"),
			last = await post(chat.id, "post-00000000000002");
		const foreign = await post(other.id, "post-00000000000003");
		expect((await visitor(last, "")).status).toBe(401);
		expect((await visitor(foreign)).status).toBe(400);
		expect(await inspect()).toEqual([]);
		expect(await (await visitor(0)).json()).toEqual([]);
		expect(await inspect()).toEqual([{ name: "Rae", online: true, through: 0 }]);
		await roster();
		expect(await (await visitor(last)).json()).toEqual([{ name: "Owner", online: true, through: 0 }]);
		expect((await visitor(first)).ok).toBe(true);
		expect(await roster()).toEqual([{ name: "Rae", online: true, through: last }]);
		await host.close();
		host = await start();
		const time = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 45_000);
		try {
			expect(await roster()).toEqual([{ name: "Rae", online: false, through: last }]);
		} finally {
			time.mockRestore();
		}
		expect((await owner(`/members/${invite.pathname.split("/").pop()}`, undefined, chat.id, "DELETE")).ok).toBe(true);
		expect((await visitor(last)).status).toBe(401);
		expect(await roster()).toEqual([]);
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
