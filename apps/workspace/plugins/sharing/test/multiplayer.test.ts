import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

async function multiplayer() {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-multiplayer-"));
	const origin = "https://friends.test";
	const host = await createTomeServer({ dataDir, port: 0, phone: { origin, port: 0, sharing: true } });
	onTestFinished(async () => {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	});
	const model = fauxProvider({ provider: "team", models: [{ id: "demo", name: "Demo" }] });
	host.auth.models.setProvider(model.provider);
	await host.db.updateSettings({ defaultProvider: "team", defaultModel: "demo" });
	const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
	const owner = (path = "", method = "GET", payload?: unknown) =>
		fetch(`${host.url}/api/channels/${chat.id}${path}`, {
			method,
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify(payload),
		});
	const roster = async () => (await owner("/sharing")).json();
	async function invite(name: string) {
		const link = new URL((await (await owner("/sharing", "POST", { name, role: "collaborator" })).json()).url);
		const id = link.pathname.split("/").at(-1);
		if (!id) throw new Error("Missing invite ID");
		const member = `/sharing/members/${id}`;
		const grant = (input: unknown) => owner(`${member}/session`, "PUT", input);
		const role = (role: string, history = "conversation") => owner(member, "PATCH", { role, history });
		const url = `http://127.0.0.1:${host.phonePort}/api${link.pathname}`;
		let cookie = "";
		const visit = (path = "", body?: unknown) =>
			fetch(url + path, {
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
	return { host, chat, model, owner, roster, invite };
}

it("attributes each participant's messages, handles retries once and rechecks direct steering access", async () => {
	const { host, chat, model, owner, roster, invite } = await multiplayer();
	const maya = await invite("Maya");
	const sam = await invite("Sam");
	await maya.role("collaborator");
	expect((await maya.grant({ steer: true })).ok).toBe(false);
	await maya.accept();
	await sam.accept();
	const prompt = { nonce: "guest-turn-12345678", body: "Make the heading blue", delivery: "steer" };
	expect((await maya.visit("/agent", prompt)).status).toBe(403);
	expect((await maya.grant({ steer: true })).status).toBe(200);
	await maya.visit("/presence", { through: 0 });
	expect((await roster()).members[0]).toMatchObject({ name: "Maya", online: true, joined: true, steer: true });
	expect((await maya.feed()).canSteer).toBe(true);
	expect((await sam.visit("/agent", prompt)).status).toBe(403);
	expect((await maya.visit("/agent", { ...prompt, name: "Owner", provider: "other" })).status).toBe(400);
	model.setResponses([fauxAssistantMessage("Blue."), fauxAssistantMessage("Done.")]);
	const submitted = await Promise.all([maya.visit("/agent", prompt), maya.visit("/agent", prompt)]);
	expect(submitted.map((r) => r.status)).toEqual([200, 200]);
	await expect.poll(() => host.runtime.isChannelRunning(chat.id)).toBe(false);
	expect(model.state.callCount).toBe(1);
	const privateData = vi.spyOn(host.db, "listSubagents");
	const feed = await maya.feed();
	expect(privateData).not.toHaveBeenCalled();
	privateData.mockRestore();
	expect(feed.messages[0]).toMatchObject({
		content: prompt.body,
		guest: { name: "Maya", delivery: "steer" },
	});
	await sam.role("collaborator", "answers");
	expect((await sam.grant({ steer: true })).ok).toBe(true);
	expect((await sam.visit("/agent", { ...prompt, delivery: "followUp", body: "Add a footer" })).ok).toBe(true);
	await expect.poll(() => host.runtime.isChannelRunning(chat.id)).toBe(false);
	expect((await host.runtime.getChannelDetail(chat.id))?.messages[2]?.guest).toEqual({
		name: "Sam",
		delivery: "followUp",
	});
	expect((await roster()).lastGuestRequest).toEqual({ name: "Sam", delivery: "followUp" });
	expect((await maya.visit("/agent", prompt)).ok).toBe(true);
	expect((await roster()).lastGuestRequest).toEqual({ name: "Sam", delivery: "followUp" });
	expect((await sam.feed()).messages.map((m: { content: string }) => m.content)).toEqual(["Blue.", "Done."]);
	const other = await host.runtime.createChannel({ agentId: "agent-tome" });
	expect(
		(await owner("/sharing/access", "PUT", { scope: "workspace", group: "Team", members: [maya.id], role: "editor" }))
			.ok,
	).toBe(true);
	expect((await maya.visit(`/in/${other.id}/agent`, prompt)).ok).toBe(false);
	for (const key of ["posting", "history"]) {
		const limits = { posting: true, history: true, downloads: true, stop: true };
		await owner("/sharing/project", "PUT", { ...limits, [key]: false });
		expect((await maya.feed()).canSteer).toBeFalsy();
		expect((await maya.visit("/agent", prompt)).status).toBe(403);
		await owner("/sharing/project", "PUT", limits);
	}
	await maya.role("viewer");
	await maya.role("collaborator");
	expect((await maya.visit("/agent", prompt)).status).toBe(403);
	await owner(sam.member, "DELETE");
	expect((await sam.visit("/agent", prompt)).status).toBe(401);
});

it("rechecks the guest after resolving the model if the owner withdrew access", async () => {
	const { host, chat, model, invite } = await multiplayer();
	const maya = await invite("Maya");
	await maya.accept();
	await maya.role("collaborator");
	expect((await maya.grant({ steer: true })).ok).toBe(true);
	const resolve = host.auth.resolveModelRef.bind(host.auth);
	const pending = vi.spyOn(host.auth, "resolveModelRef").mockImplementationOnce(async (overrides) => {
		await maya.grant({ steer: false });
		return resolve(overrides);
	});
	try {
		const response = await maya.visit("/agent", {
			nonce: "new-input-12345678",
			delivery: "followUp",
			body: "Change the title",
		});
		expect(response.status).toBe(403);
		expect(model.state.callCount).toBe(0);
		expect((await host.runtime.getChannelDetail(chat.id))?.messages).toEqual([]);
	} finally {
		pending.mockRestore();
	}
});

it("shares one running development preview without sharing its port, lifecycle or next launch", async () => {
	const { host, chat, owner, roster, invite } = await multiplayer();
	const maya = await invite("Maya");
	await maya.accept();
	const root = (await host.db.getAgent(chat.agentId))?.workspaceDir;
	if (!root) throw new Error("Missing workspace");
	await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { dev: "node server.cjs" } }));
	await writeFile(
		join(root, "server.cjs"),
		`require("node:fs").writeFileSync("server.port",process.env.PORT);
		require("node:http").createServer((req,res)=>{
		res.setHeader("content-type","text/html");
		res.end('<title>Design</title><input autofocus oninput="document.title=this.value">');
	}).listen(+process.env.PORT,process.env.HOST)`,
	);
	const launch = () => owner("/preview/app", "POST", { action: "start", entry: "package.json" });
	expect((await launch()).status).toBe(200);
	const previewId = (await roster()).previewId;
	expect(previewId).toBeTruthy();
	const path = `/preview/${previewId}`;
	expect((await maya.visit(path)).ok).toBe(false);
	const grant = (preview: string) => maya.grant({ preview, previewId });
	expect((await grant("read")).ok).toBe(true);
	expect((await maya.feed()).preview).toEqual({ id: previewId, access: "read" });
	await expect.poll(async () => (await (await maya.visit(path)).json()).title).toBe("Design");
	const type = { action: "text", text: "Reviewed" };
	expect((await maya.visit(path, type)).status).toBe(403);
	expect((await grant("edit")).ok).toBe(true);
	for (const action of ["start", "forward", "stop", "reload", "desktop", "phone"])
		expect((await maya.visit(path, { action })).ok).toBe(false);
	expect((await maya.visit(path, type)).ok).toBe(true);
	await expect.poll(async () => (await (await owner("/preview/app")).json()).title).toBe("Reviewed");
	const limits = { posting: true, history: true, downloads: true, stop: true };
	await owner("/sharing/conversation", "PUT", { ...limits, posting: false });
	expect((await maya.feed()).preview.access).toBe("read");
	expect((await maya.visit(path, type)).status).toBe(403);
	await owner("/sharing/conversation", "PUT", { ...limits, history: false });
	expect((await maya.feed()).preview).toBeUndefined();
	expect((await maya.visit(path)).status).toBe(403);
	await owner("/sharing/conversation", "PUT", limits);
	await maya.role("viewer");
	expect((await maya.visit(path, type)).ok).toBe(false);
	expect((await grant("edit")).status).toBe(403);
	await maya.role("collaborator");
	expect((await grant("edit")).ok).toBe(true);
	const port = await readFile(join(root, "server.port"), "utf8");
	const listening = () =>
		fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(1000) }).then(
			async (res) => {
				await res.body?.cancel();
				return true;
			},
			() => false,
		);
	expect(await listening()).toBe(true);
	expect((await owner("/preview/app", "POST", { action: "stop" })).ok).toBe(true);
	await expect.poll(listening, { timeout: 4000 }).toBe(false);
	expect((await launch()).ok).toBe(true);
	expect((await maya.feed()).preview).toBeUndefined();
	expect((await maya.visit(path)).ok).toBe(false);
	expect((await grant("edit")).ok).toBe(false);
}, 20000);

it("withholds an in-flight transcript if the owner revokes history while it loads", async () => {
	const { host, invite } = await multiplayer();
	const guest = await invite("Maya");
	await guest.accept();
	await guest.role("collaborator");
	const read = host.runtime.sharedMessages.bind(host.runtime);
	vi.spyOn(host.runtime, "sharedMessages").mockImplementationOnce(async (channel) => {
		const messages = await read(channel);
		expect((await guest.role("viewer", "none")).ok).toBe(true);
		return messages;
	});
	expect((await guest.visit()).status).toBe(401);
	expect((await guest.feed()).history).toBeUndefined();
});

it("caps a direct invitation and its steering grant with the strongest applicable rule", async () => {
	const { owner, roster, invite } = await multiplayer();
	const person = await invite("Noah");
	await person.accept();
	await person.role("collaborator");
	expect((await person.grant({ steer: true })).ok).toBe(true);
	const rule = (scope: string, role: string) =>
		owner("/sharing/access", "PUT", { scope, role, members: [person.id], group: "Reviewers" });
	expect((await rule("workspace", "viewer")).ok).toBe(true);
	expect((await rule("conversation", "editor")).ok).toBe(true);
	expect((await person.feed()).role).toBe("viewer");
	expect((await person.feed()).canSteer).toBeFalsy();
	expect((await person.visit("/agent", { nonce: "test-nonce-001234", body: "Hold", delivery: "steer" })).status).toBe(
		403,
	);
	expect((await person.grant({ steer: true })).status).toBe(403);
	expect((await roster()).members[0]).toMatchObject({ role: "collaborator", effectiveRole: "viewer" });
	expect((await rule("workspace", "remove")).ok).toBe(true);
	expect((await person.feed()).canSteer).toBe(true);
	expect((await rule("project", "blocked")).ok).toBe(true);
	expect((await person.visit()).status).toBe(401);
});

it("applies workspace limits to existing and future projects without editing their local grants", async () => {
	const { host, owner, roster, invite } = await multiplayer();
	expect((await owner("/sharing/workspace", "DELETE")).status).toBe(404);
	const visitor = await invite("Riley");
	await visitor.accept();
	await visitor.role("collaborator");
	const open = { posting: true, history: true, stop: true, downloads: true };
	const closed = { posting: false, history: false, stop: false, downloads: false };
	expect((await owner("/sharing/workspace", "PUT", closed)).status).toBe(200);
	expect((await owner("/sharing/conversation", "PUT", open)).ok).toBe(true);
	expect(await roster()).toMatchObject({ workspace: closed, effective: closed, project: open, conversation: open });
	expect(await visitor.feed()).toMatchObject({ role: "viewer" });
	const other = await host.db.createProject({ name: "New" });
	const chat = await host.runtime.createChannel({ agentId: other.id });
	const limits = async () =>
		(
			await fetch(`${host.url}/api/channels/${chat.id}/sharing`, {
				headers: { "x-tome-token": host.token },
			})
		).json();
	expect((await limits()).effective).toEqual(closed);
	expect((await owner("/sharing/workspace", "PUT", open)).ok).toBe(true);
	expect((await limits()).effective).toEqual(open);
	expect((await visitor.feed()).role).toBe("collaborator");
});

it("allows a retry at the guest post limit and keeps the next invitation independent", async () => {
	const { host, chat, invite, owner } = await multiplayer();
	const first = await invite("Cam");
	const second = await invite("Alex");
	await first.accept();
	await second.accept();
	const post = { nonce: "first-message-001", body: "Keep this one" };
	expect((await first.visit("/messages", post)).ok).toBe(true);
	await host.db.sqlite.run(
		`WITH RECURSIVE extra(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM extra WHERE n<999)
        INSERT INTO tome_app_posts(channel_id,author_id,nonce,author,body,created_at)
        SELECT ?,?,printf('other-message-%04d',n),'Cam','message','2026-01-01' FROM extra`,
		chat.id,
		first.id,
	);
	expect((await first.visit("/messages", post)).ok).toBe(true);
	expect((await first.visit("/messages", { ...post, body: "Replacement" })).status).toBe(409);
	expect((await first.visit("/messages", { ...post, nonce: "another-message-002" })).status).toBe(429);
	expect((await second.visit("/messages", post)).ok).toBe(true);
	expect((await owner("/sharing", "DELETE")).status).toBe(404);
	expect((await first.visit()).ok).toBe(true);
});

it("keeps an invitation suspended when the project chain is missing or cyclic", async () => {
	const { host, invite, owner } = await multiplayer();
	const person = await invite("Robin");
	await person.accept();
	const setParent = (parentId: string | null) =>
		host.db.sqlite.run(
			"UPDATE tome_app_agents SET defaults_json=? WHERE id='agent-tome'",
			parentId && JSON.stringify({ parentId, model: false, instructions: false }),
		);
	await setParent("missing");
	expect((await person.visit()).status).toBe(401);
	await setParent(null);
	expect((await person.visit()).ok).toBe(true);
	expect(
		(
			await owner("/sharing/access", "PUT", {
				scope: "workspace",
				role: "blocked",
				members: [person.id],
				group: "",
			})
		).ok,
	).toBe(true);
	await setParent("agent-tome");
	expect((await person.visit()).status).toBe(401);
});
