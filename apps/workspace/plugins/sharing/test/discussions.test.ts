import { expectPresent } from "../../../../../test/expect-present.ts";
import { fauxProvider, fauxAssistantMessage } from "@tome/ai";
import { createServer } from "node:net";
import { once } from "node:events";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("keeps guest access scoped to authorized discussions through retries, role changes, restart and revocation", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-share-"));
	const origin = "https://mini.example.test";
	const start = (sharing: boolean) =>
		createTomeServer({ dataDir, port: 0, devMode: true, phone: { origin, port: 0, sharing } });
	let host = await start(false);
	try {
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		const other = await host.runtime.createChannel({ agentId: "agent-tome" });
		const owner = (path = "", method = "GET", payload?: unknown, id = chat.id) =>
			fetch(`${host.url}/api/channels/${id}/sharing${path}`, {
				method,
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				body: JSON.stringify(payload),
			});
		expect((await owner()).status).toBe(404);
		await host.close();
		host = await start(true);
		expect((await owner()).status).toBe(200);
		const invite = () => owner("", "POST", { name: "Maya", role: "viewer" });
		expect((await owner("", "POST", { name: "M", role: "owner" })).status).toBe(400);
		const issued = await invite();
		expect(issued.status).toBe(201);
		const { url } = await issued.json();
		const link = new URL(url);
		expect(link.origin).toBe(origin);
		const id = link.pathname.split("/").at(-1);
		expect((await invite()).status).toBe(409);
		const session = await owner().then((r) => r.json());
		expect(session.members[0]).toMatchObject({ id, name: "Maya", joined: false });
		expect(JSON.stringify(session)).not.toContain(link.hash.slice(1));
		const remote = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${host.phonePort}${path}`, init);
		const root = `/api${link.pathname}`;
		const joinGuest = (site = origin) =>
			remote(`${root}/join`, {
				method: "POST",
				headers: { origin: site },
				body: JSON.stringify({ token: link.hash.slice(1) }),
			});
		expect((await joinGuest("https://other.test")).status).toBe(403);
		const joins = await Promise.all([joinGuest(), joinGuest()]);
		expect(joins.map((r) => r.status).sort()).toEqual([200, 401]);
		const cookie = expectPresent(
			expectPresent(expectPresent(joins.find((r) => r.ok)).headers.get("set-cookie")).split(";")[0],
		);
		const headers = { cookie, origin };
		const subtree = `${root}/in/${other.id}`;
		const scopedGrant = (scope: string, role: string, channel = chat.id) =>
			owner("/access", "PUT", { members: [id], scope, role, group: "Design" }, channel);
		expect((await remote(subtree, { headers })).ok).toBe(false);
		expect((await scopedGrant("project", "editor")).status).toBe(200);
		expect(await (await remote(subtree, { headers })).json()).toMatchObject({ role: "collaborator" });
		const next = await host.runtime.createChannel({ agentId: "agent-tome" });
		expect((await remote(`${root}/in/${next.id}`, { headers })).status).toBe(200);
		expect((await scopedGrant("conversation", "blocked", other.id)).status).toBe(200);
		expect((await remote(subtree, { headers })).ok).toBe(false);
		expect((await scopedGrant("project", "remove")).status).toBe(200);
		expect((await remote(`${root}/in/${next.id}`, { headers })).ok).toBe(false);
		expect((await scopedGrant("conversation", "remove", other.id)).status).toBe(200);

		for (const path of [
			"/api/bootstrap",
			"/api/devices",
			`/api/channels/${chat.id}/sharing`,
			`/api/channels/${other.id}`,
		]) {
			expect((await remote(path, { headers })).ok).toBe(false);
		}
		const read = () => remote(root, { headers });
		const post = (body = "Can you check?", site = origin) =>
			remote(`${root}/messages`, {
				method: "POST",
				headers: { cookie, origin: site },
				body: JSON.stringify({ body, nonce: "message-12345678" }),
			});
		expect((await post()).status).toBe(403);
		const member = `/members/${id}`;
		const diskPath = join(host.db.attachmentsDir, "report.txt");
		await writeFile(diskPath, "Only the shared file.");
		const file = {
			filename: "report.txt",
			mimeType: "text/plain",
			modality: "document" as const,
			sizeBytes: 21,
			diskPath,
		};
		const report = await host.db.createAttachment({ ...file, channelId: chat.id });
		const foreign = await host.db.createAttachment({ ...file, channelId: other.id });
		const grant = (key: string, method = "PUT") => owner(`${member}/files/${key}`, method);
		const download = (key: string) => remote(`${root}/files/${key}`, { headers });
		expect((await download(report.id)).status).toBe(404);
		expect((await grant(foreign.id)).status).toBe(404);
		expect((await owner(`${member}/files/${report.id}`, "PUT", { access: "edit" })).status).toBe(400);
		expect((await grant(report.id)).ok).toBe(true);
		expect((await grant(report.id)).ok).toBe(true);
		expect((await (await read()).json()).files).toEqual([{ id: report.id, filename: "report.txt" }]);
		expect((await (await owner()).json()).files[0].members).toEqual([id]);
		expect((await download(foreign.id)).status).toBe(404);
		if (process.platform === "linux") {
			const socketPath = join(host.db.attachmentsDir, "closed-file");
			const listener = createServer();
			// The full path to the fixture can exceed the Linux socket name limit.
			const directory = await open(host.db.attachmentsDir, "r");
			try {
				listener.listen(`/proc/self/fd/${directory.fd}/closed-file`);
				await once(listener, "listening");
				const unavailable = await host.db.createAttachment({
					...file,
					filename: "unavailable.txt",
					diskPath: socketPath,
					channelId: chat.id,
				});
				expect((await grant(unavailable.id)).ok).toBe(true);
				expect((await download(unavailable.id)).status).toBe(404);
				expect((await grant(unavailable.id, "DELETE")).ok).toBe(true);
			} finally {
				listener.close();
				await directory.close();
			}
		}
		const inheritedDownload = () => remote(`${subtree}/files/${foreign.id}`, { headers });
		expect((await scopedGrant("workspace", "viewer")).ok).toBe(true);
		expect((await inheritedDownload()).status).toBe(404);
		expect((await owner(`${member}/files/${foreign.id}`, "PUT", undefined, other.id)).ok).toBe(true);
		expect(await (await inheritedDownload()).text()).toBe("Only the shared file.");
		expect((await download(foreign.id)).status).toBe(404);
		expect((await owner(`${member}/files/${foreign.id}`, "DELETE", undefined, other.id)).ok).toBe(true);
		expect((await inheritedDownload()).status).toBe(404);
		const audience = (access: string) =>
			owner("/audience", "PUT", { extension: "file", id: foreign.id, access }, other.id);
		expect((await audience("read")).ok).toBe(true);
		expect(await (await inheritedDownload()).text()).toBe("Only the shared file.");
		expect((await download(foreign.id)).status).toBe(404);
		const blockPath = `${member}/files/${foreign.id}`;
		expect((await owner(blockPath, "PUT", { access: "blocked" }, other.id)).ok).toBe(true);
		expect((await inheritedDownload()).status).toBe(404);
		expect((await (await remote(subtree, { headers })).json()).files).toBeUndefined();
		expect((await (await owner("", "GET", undefined, other.id)).json()).files[0].blocked).toEqual([id]);
		expect((await owner(blockPath, "PUT", { access: "edit" }, other.id)).ok).toBe(false);
		await host.close();
		host = await start(true);
		expect((await inheritedDownload()).status).toBe(404);
		expect((await owner(blockPath, "DELETE", undefined, other.id)).ok).toBe(true);
		expect((await inheritedDownload()).status).toBe(200);
		expect((await audience("private")).ok).toBe(true);
		expect((await inheritedDownload()).status).toBe(404);
		expect((await scopedGrant("workspace", "remove")).ok).toBe(true);
		const shared = await download(report.id);
		expect(shared.headers.get("content-disposition")).toContain("attachment");
		expect(await shared.text()).toBe("Only the shared file.");
		const limits = { downloads: false, history: false, stop: false, posting: false };
		const project = (policy: typeof limits) => owner("/project", "PUT", policy, other.id);
		expect((await owner("/project", "PUT", { ...limits, unrelated: true })).status).toBe(400);
		expect((await project(limits)).ok).toBe(true);
		expect((await (await owner()).json()).project).toEqual(limits);
		expect((await download(report.id)).status).toBe(404);
		expect((await (await read()).json()).files).toBeUndefined();
		expect(
			(await owner(member, "PATCH", { role: "collaborator", control: "stop", history: "conversation" })).ok,
		).toBe(true);
		expect((await post()).status).toBe(403);
		const restricted = await (await read()).json();
		expect(restricted.role).toBe("viewer");
		expect(restricted.history).toBeUndefined();
		expect(restricted.work.canStop).toBe(false);
		expect((await remote(`${root}/stop`, { method: "POST", headers: { cookie, origin } })).status).toBe(403);
		const separate = await host.db.createProject({ name: "Different project" });
		const unrelated = await host.runtime.createChannel({ agentId: separate.id });
		const allowed = { downloads: true, history: true, stop: true, posting: true };
		expect((await (await owner("", "GET", undefined, unrelated.id)).json()).project).toEqual(allowed);
		expect((await project(allowed)).ok).toBe(true);
		expect((await download(report.id)).ok).toBe(true);
		expect((await owner(member, "PATCH", { role: "viewer" })).ok).toBe(true);
		expect((await grant(report.id, "DELETE")).ok).toBe(true);
		expect((await download(report.id)).status).toBe(404);
		const stop = () => remote(`${root}/stop`, { method: "POST", headers: { cookie, origin } });
		expect((await stop()).status).toBe(403);
		expect((await owner(member, "PATCH", { role: "viewer", control: "status" })).ok).toBe(true);
		expect((await (await read()).json()).work).toEqual({ active: false, canStop: false });
		expect((await stop()).status).toBe(403);
		expect((await owner(member, "PATCH", { role: "viewer", control: "stop" })).ok).toBe(true);
		expect((await stop()).status).toBe(200);
		expect((await owner(member, "PATCH", { role: "viewer", history: "answers" })).ok).toBe(true);
		expect(await (await read()).json()).toMatchObject({ history: "answers", messages: [] });
		const fake = fauxProvider({ provider: "share-test", models: [{ id: "test", name: "Test" }] });
		host.auth.models.setProvider(fake.provider);
		fake.setResponses([fauxAssistantMessage("Finished.")]);
		await host.runtime.sendMessage(chat.id, {
			content: "Only the owner sees this.",
			provider: "share-test",
			modelId: "test",
		});
		await expect.poll(async () => host.runtime.isChannelRunning(chat.id)).toBe(false);
		const replies = await (await read()).json();
		expect(replies.messages).toEqual([
			{ id: expect.stringMatching(/^[a-f0-9]{24}$/), role: "assistant", content: "Finished." },
		]);
		expect(JSON.stringify(replies)).not.toContain("Only the owner");
		expect((await owner(member, "PATCH", { role: "viewer", history: "conversation" })).ok).toBe(true);
		expect((await (await read()).json()).messages).toHaveLength(2);
		expect((await post()).status).toBe(403);
		const collaborate = { role: "collaborator" };
		expect((await owner(member, "PATCH", collaborate, other.id)).status).toBe(404);
		expect((await owner(member, "PATCH", collaborate)).ok).toBe(true);
		expect((await stop()).status).toBe(403);
		expect((await post("   ")).status).toBe(400);
		expect((await post("a".repeat(50000))).status).toBe(413);
		expect((await post("Hi", "https://other.test")).status).toBe(403);
		const writes = await Promise.all([post(), post()]);
		expect(writes.every((r) => r.ok)).toBe(true);
		expect((await post("Changed")).status).toBe(409);
		expect((await owner("/messages", "POST", { body: "Approved text", nonce: "message-12345678" })).ok).toBe(true);
		await host.close();
		host = await start(true);
		const feed = await read().then((r) => r.json());
		expect(Object.keys(feed).sort()).toEqual(["name", "posts", "role"]);
		expect(feed.posts).toMatchObject([
			{ author: "Maya", body: "Can you check?", owner: false },
			{ author: "Owner", body: "Approved text", owner: true },
		]);
		expect((await owner("", "GET", undefined, other.id).then((r) => r.json())).posts).toEqual([]);
		expect((await owner(member, "PATCH", { role: "viewer" })).ok).toBe(true);
		expect((await post()).status).toBe(403);
		expect((await read()).ok).toBe(true);
		expect((await grant(report.id)).ok).toBe(true);
		expect((await owner(member, "DELETE")).ok).toBe(true);
		expect((await download(report.id)).status).toBe(404);
		expect((await read()).status).toBe(401);
		expect((await joinGuest()).status).toBe(401);
		const expiring = new URL((await (await invite()).json()).url);
		await host.db.sqlite.run("UPDATE tome_app_members SET expires=0");
		expect(
			(
				await remote(`/api${expiring.pathname}/join`, {
					method: "POST",
					headers,
					body: JSON.stringify({ token: expiring.hash.slice(1) }),
				})
			).status,
		).toBe(401);
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
