import { fauxProvider } from "@tome/ai";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
export async function multiplayer(appExtensions?: readonly AppExtension[]) {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-multiplayer-"));
	const origin = "https://friends.test";
	const start = () =>
		createTomeServer({
			dataDir,
			...(appExtensions && { appExtensions }),
			port: 0,
			phone: { origin, port: 0, sharing: true },
		});
	let host = await start();
	async function restart() {
		await host.close();
		host = await start();
		return host;
	}
	onTestFinished(async () => {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	});
	const model = fauxProvider({ provider: "team", models: [{ id: "demo", name: "Demo" }] });
	host.auth.models.setProvider(model.provider);
	await host.db.updateSettings({ defaultProvider: "team", defaultModel: "demo" });
	const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
	const ownerIn = (id: string, path = "", method = "GET", payload?: unknown) =>
		fetch(`${host.url}/api/channels/${id}${path}`, {
			method,
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify(payload),
		});
	const owner = ownerIn.bind(undefined, chat.id);
	const roster = async () => (await owner("/sharing")).json();
	async function invite(name: string) {
		const link = new URL((await (await owner("/sharing", "POST", { name, role: "collaborator" })).json()).url);
		const id = link.pathname.split("/").at(-1);
		if (!id) throw new Error("Missing invite ID");
		const member = `/sharing/members/${id}`;
		const grant = (input: unknown) => owner(`${member}/session`, "PUT", input);
		const role = (role: string, history = "conversation") => owner(member, "PATCH", { role, history });
		let cookie = "";
		const visit = (path = "", body?: unknown) =>
			fetch(`http://127.0.0.1:${host.phonePort}/api${link.pathname}${path}`, {
				method: body ? "POST" : "GET",
				headers: { cookie, origin },
				body: JSON.stringify(body),
			});
		const accept = async () => {
			const joined = await visit("/join", { token: link.hash.slice(1) });
			cookie = joined.headers.get("set-cookie")?.split(";")[0] ?? "";
			expect(cookie).toBeTruthy();
		};
		return { id, member, grant, role, visit, accept, feed: async () => (await visit()).json() };
	}
	return {
		get host() {
			return host;
		},
		origin,
		chat,
		model,
		owner,
		ownerIn,
		roster,
		invite,
		restart,
	};
}
