import { fork } from "node:child_process";
import { copyWorkspace } from "../../backups/server/workspace-copy.js";
import { DatabaseSync } from "node:sqlite";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { WebSocketServer, WebSocket } from "ws";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { cleanups, startServer } from "../../../test/host/fixtures/test-server.js";
import type { DiscordBot, DiscordExchange } from "@tome/shared";

const bot = "123456789012345678",
	guild = "223456789012345678",
	channel = "323456789012345678",
	user = "423456789012345678",
	role = "523456789012345678";
const token = "test-placeholder-no-real-credentials";
const base = "/api/discord",
	detail = `${base}/${bot}`,
	link = `${detail}/links/${channel}`;
const write = (input: unknown, method = "POST") => ({ method, body: JSON.stringify(input) });
const enable = (enabled: boolean) => write({ name: "discord", enabled });
const grant = { provider: "faux-a2a", model: "faux-1", guild, users: [user], roles: [role], threads: true };
const message = {
	id: "623456789012345678",
	guild_id: guild,
	channel_id: channel,
	author: { id: user },
	type: 0,
	content: `<@${bot}> Hello there`,
	mentions: [{ id: bot }],
};

async function setup() {
	cleanups.push(async () => {
		vi.restoreAllMocks();
	});
	const net = await import("../server/network.js");
	const gateway = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(gateway, "listening");
	cleanups.push(async () => {
		for (const client of gateway.clients) client.terminate();
		await new Promise<void>((done) => gateway.close(() => done()));
	});
	const host = await startServer();
	const { api } = host;
	expect((await api(base)).status).toBe(404);
	expect((await api("/api/optional-apps", enable(true))).status).toBe(200);
	const address = gateway.address();
	if (!address || typeof address === "string") throw new Error("No gateway port.");
	const frames: unknown[] = [];
	let ready = 0;
	gateway.on("connection", (client) => {
		client.on("message", (raw) => {
			const command = JSON.parse(raw.toString());
			frames.push(command);
			if (command.op === 2) {
				ready++;
				client.send(
					JSON.stringify({
						op: 0,
						t: "READY",
						s: 1,
						d: { session_id: "test-session", resume_gateway_url: "wss://gateway.discord.gg", user: { id: bot } },
					}),
				);
			}
			if (command.op === 1) client.send('{"op":11,"d":null}');
		});
		client.send('{"op":10,"d":{"heartbeat_interval":45000}}');
	});
	vi.spyOn(net.network, "connect").mockImplementation(() => new WebSocket(`ws://127.0.0.1:${address.port}`));
	const posts: { url: string; body: unknown }[] = [];
	const request = vi.spyOn(net.network, "request").mockImplementation(async (url, options) => {
		const secret = new Headers(options.headers).get("authorization");
		if (secret === "Bot incorrect") return new Response("secret", { status: 401 });
		if (secret === "Bot different") return Response.json({ id: user, username: "Not this bot", bot: true });
		if (url.endsWith("/users/@me")) return Response.json({ id: bot, username: "Lumen", bot: true });
		if (url.includes("/users/@me/guilds")) return Response.json([{ id: guild, name: "Studio", extra: "not public" }]);
		if (url.endsWith(`/guilds/${guild}/channels`))
			return Response.json([
				{ id: channel, name: "lounge", type: 0 },
				{ id: role, name: "voice", type: 2 },
			]);
		if (url.endsWith(`/channels/${user}`))
			return Response.json({ id: user, type: 11, guild_id: guild, parent_id: channel });
		if (url.endsWith("/messages")) {
			posts.push({ url, body: JSON.parse(String(options.body)) });
			return Response.json({ id: "723456789012345678" });
		}
		return new Response(null, { status: 404 });
	});
	let serial = 1;
	const emit = (data: unknown) => {
		for (const client of gateway.clients)
			client.send(JSON.stringify({ op: 0, t: "MESSAGE_CREATE", s: ++serial, d: data }));
	};
	const bots = async () => (await api<DiscordBot[]>(base)).data;
	const activity = async () => (await api<DiscordExchange[]>(link)).data;
	async function connect() {
		const added = await api(base, write({ token }));
		expect(added.status).toBe(201);
		expect(JSON.stringify(added.data)).not.toContain(token);
		await expect.poll(async () => (await bots())[0]?.state).toBe("online");
	}
	return { ...host, gateway, frames, posts, emit, request, bots, activity, connect, connections: () => ready };
}

it("requires a verified bot identity, encrypts the token and only links text channels to explicit people", async () => {
	const { api, server, connect, bots, frames, request, connections } = await setup();
	expect((await api(base, write({ token: "incorrect" }))).status).toBe(400);
	expect(await bots()).toEqual([]);
	await connect();
	expect(request.mock.calls[1]?.[0]).toBe("https://discord.com/api/v10/users/@me");
	expect(frames).toContainEqual(
		expect.objectContaining({ op: 2, d: expect.objectContaining({ token, intents: 513 }) }),
	);
	const row = await server.db.sqlite.get<{ token: string }>("SELECT token FROM tome_app_discord_bots");
	expect(row?.token).toMatch(/^v1:/);
	expect(JSON.stringify(await bots())).not.toContain(token);
	expect((await api(base, write({ token }))).status).toBe(409);
	expect((await api(detail, write({ token: "different" }, "PUT"))).status).toBe(409);
	expect((await api(`${detail}/guilds`)).data).toEqual([{ id: guild, name: "Studio" }]);
	expect((await api(`${detail}/guilds/${guild}/channels`)).data).toEqual([{ id: channel, name: "lounge" }]);
	expect((await api(link, write({ ...grant, users: [], roles: [] }, "PUT"))).status).toBe(400);
	expect((await api(`${detail}/links/${role}`, write(grant, "PUT"))).status).toBe(404);
	expect((await api(link, write(grant, "PUT"))).status).toBe(200);
	expect(await bots()).toMatchObject([{ id: bot, name: "Lumen", links: [{ channel, name: "lounge", ...grant }] }]);
	expect((await api(detail, write({ token: "new-token" }, "PUT"))).status).toBe(200);
	await expect.poll(connections).toBe(2);
	expect((await api(detail, write({ paused: true }, "PUT"))).status).toBe(200);
	expect(await bots()).toMatchObject([{ state: "paused" }]);
	expect((await api(detail, write({ paused: false }, "PUT"))).status).toBe(200);
	await expect.poll(connections).toBe(3);
	expect((await api("/api/optional-apps", enable(false))).status).toBe(200);
	expect((await api(base)).status).toBe(404);
	await api("/api/optional-apps", enable(true));
	await expect.poll(connections).toBe(4);
	expect((await api(link, { method: "DELETE" })).status).toBe(200);
	expect((await bots())[0]?.links).toEqual([]);
	expect((await api(detail, { method: "DELETE" })).status).toBe(200);
	expect(await bots()).toEqual([]);
});

it("keeps stale link forms from replacing access or restoring an unlinked channel", async () => {
	const { api, connect, bots } = await setup();
	await connect();
	const create = { ...write(grant, "PUT"), headers: { "If-None-Match": "*" } };
	const edit = { ...write({ ...grant, threads: false }, "PUT"), headers: { "If-Match": "*" } };
	expect((await api(link, create)).status).toBe(200);
	expect((await api(link, edit)).status).toBe(200);
	expect((await api(link, create)).status).toBe(412);
	expect((await bots())[0]?.links).toMatchObject([{ channel, threads: false }]);
	expect((await api(link, { method: "DELETE" })).status).toBe(200);
	expect((await api(link, edit)).status).toBe(412);
	expect((await bots())[0]?.links).toEqual([]);
});

it("answers one eligible mention through an isolated tome agent, scopes follow-ups by sender and thread and suppresses pings", async () => {
	const { api, server, connect, emit, posts, faux, activity } = await setup();
	await server.runtime.createChannel({ agentId: "agent-tome", opening: "Secret workspace topic" });
	const prompts: string[] = [];
	faux.setResponses(
		["Private reply @everyone", "Follow-up", "Role reply", "Thread reply"].map((reply) => (context) => {
			prompts.push(JSON.stringify(context));
			return fauxAssistantMessage(reply);
		}),
	);
	await connect();
	await api(link, write(grant, "PUT"));
	for (const change of [
		{ guild_id: user },
		{ guild_id: undefined },
		{ author: { id: user, bot: true } },
		{ author: { id: role } },
		{ webhook_id: user },
		{ type: 8 },
		{ mentions: [] },
		{ content: "Hello" },
		{ content: `<@${bot}>   ` },
	]) {
		emit({ ...message, id: "123456789012345670", ...change });
	}
	emit(message);
	emit(message);
	await expect.poll(() => posts.length).toBe(1);
	expect(posts[0]).toMatchObject({
		url: `https://discord.com/api/v10/channels/${channel}/messages`,
		body: {
			content: "Private reply @everyone",
			flags: 4,
			nonce: message.id,
			enforce_nonce: true,
			allowed_mentions: { parse: [], replied_user: false },
			message_reference: { message_id: message.id, fail_if_not_exists: true },
		},
	});
	emit({ ...message, id: "623456789012345679", content: `<@!${bot}> go on` });
	emit({ ...message, id: "623456789012345680", author: { id: role }, member: { roles: [role] } });
	emit({ ...message, id: "623456789012345681", channel_id: user });
	await expect.poll(() => posts.length, { timeout: 8000 }).toBe(4);
	expect(posts[3]?.url).toContain(`/channels/${user}/messages`);
	expect(faux.state.callCount).toBe(4);
	expect(prompts[1]).toContain("Private reply");
	expect(prompts[2]).not.toContain("Private reply");
	expect(prompts[3]).not.toContain("Private reply");
	expect(prompts.join("")).not.toContain("Secret workspace topic");
	expect(prompts.join("")).not.toContain(server.db.workspacesDir);
	expect(prompts.join("")).not.toContain("read_file");
	await expect.poll(async () => (await activity()).map((r) => r.state)).toEqual(["sent", "sent", "sent", "sent"]);
	expect((await activity())[3]).toMatchObject({ user, question: "Hello there", answer: "Private reply @everyone" });
	await api(link, { method: "DELETE" });
	expect(await server.db.sqlite.get("SELECT 1 FROM tome_app_discord_exchanges")).toBeUndefined();
}, 15000);

it("drops a failed thread lookup without logging message contents and still handles the next mention", async () => {
	const { api, connect, request, emit, faux, posts, activity } = await setup();
	await connect();
	await api(link, write(grant, "PUT"));
	const warnings = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	request.mockRejectedValueOnce(new Error("private upstream detail"));
	faux.setResponses([fauxAssistantMessage("Received.")]);
	emit({ ...message, channel_id: user, content: `<@${bot}> private question` });
	emit({ ...message, id: "623456789012345679" });
	await expect.poll(() => posts.length).toBe(1);
	expect(warnings).toHaveBeenCalledWith(expect.stringMatching(/Discord mention/));
	expect(JSON.stringify(warnings.mock.calls)).not.toContain("private");
	expect((await activity()).map((entry) => entry.id)).toEqual(["623456789012345679"]);
	expect(faux.state.callCount).toBe(1);
});

it("keeps delivery uncertainty visible across reconnects and a cloned host starts with its bot paused", async () => {
	const { api, server, dataDir, connect, emit, request, faux, posts, activity, bots } = await setup();
	await connect();
	await api(link, write(grant, "PUT"));
	faux.setResponses([
		fauxAssistantMessage("Private \n@everyone"),
		fauxAssistantMessage("Second"),
		fauxAssistantMessage(`${"z".repeat(1998)}🌙 end`),
	]);
	request.mockRejectedValueOnce(new Error("uncertain response, private details"));
	emit(message);
	await expect.poll(async () => (await activity())[0]?.state).toBe("unconfirmed");
	request.mockResolvedValueOnce(new Response("secret", { status: 403 }));
	emit({ ...message, id: "623456789012345679" });
	await expect.poll(async () => (await activity())[0]?.state).toBe("rejected");
	emit({ ...message, id: "623456789012345680" });
	await expect.poll(async () => (await activity())[0]?.state).toBe("sent");
	expect(posts[0]?.body).toMatchObject({ content: `${"z".repeat(1998)}…` });
	const row = await server.db.sqlite.get("SELECT * FROM tome_app_discord_exchanges WHERE id=?", message.id);
	expect(JSON.stringify(row)).not.toMatch(/Private|@everyone|uncertain response|Hello there/);
	await api("/api/optional-apps", enable(false));
	await server.db.sqlite.run("UPDATE tome_app_discord_exchanges SET state='sending' WHERE id=?", message.id);
	await server.db.sqlite.run(
		"UPDATE tome_app_discord_exchanges SET state='thinking' WHERE id=?",
		"623456789012345679",
	);
	await api("/api/optional-apps", enable(true));
	await expect.poll(async () => (await bots())[0]?.state).toBe("online");
	emit(message);
	await expect
		.poll(async () => (await activity()).map((row) => row.state))
		.toEqual(["sent", "interrupted", "unconfirmed"]);
	expect(faux.state.callCount).toBe(3);
	expect(posts).toHaveLength(1);
	await server.close();
	const copy = `${dataDir}-copy`;
	cleanups.push(() => rm(copy, { recursive: true, force: true }));
	copyWorkspace(dataDir, copy);
	const snapshot = new DatabaseSync(join(copy, "tome.sqlite"), { readOnly: true });
	try {
		expect(snapshot.prepare("SELECT paused FROM tome_app_discord_bots").get()?.paused).toBe(1);
	} finally {
		snapshot.close();
	}
});

it("stops an in-flight reply on unlink, ignores the pending queue and never changes private channels", async () => {
	const { api, connect, emit, faux, posts, server, request } = await setup();
	await connect();
	await api(link, write(grant, "PUT"));
	const ready = Promise.withResolvers<void>(),
		waiting = Promise.withResolvers<void>();
	faux.setResponses([
		async () => {
			ready.resolve();
			await waiting.promise;
			return fauxAssistantMessage("This reply should be dropped");
		},
	]);
	emit(message);
	emit({ ...message, id: "623456789012345679" });
	try {
		await ready.promise;
		await api(link, { method: "DELETE" });
	} finally {
		waiting.resolve();
	}
	await api("/api/optional-apps", enable(false));
	expect(faux.state.callCount).toBe(1);
	expect(request.mock.calls.map(([url]) => url)).not.toContain(`https://discord.com/api/v10/channels/${channel}`);
	expect(posts).toEqual([]);
	expect(await server.db.sqlite.get("SELECT id FROM tome_app_discord_exchanges")).toBeUndefined();
	expect(await server.db.sqlite.get("SELECT id FROM tome_app_channels")).toBeUndefined();
});

it("limits paid work even when many blocked requests arrive and caps encrypted history", async () => {
	const { api, server, connect, emit, activity, faux } = await setup();
	await connect();
	await api(link, write(grant, "PUT"));
	const { exchangeHistory } = await import("../server/archive.js");
	const { SecretBox } = await import("../../../src/security.js");
	const records = exchangeHistory(server.db.sqlite, new SecretBox(server.db.dataDir));
	for (let i = 0; i < 111; i++) {
		const admitted = await records.claim(
			{ ...grant, channel },
			{
				room: channel,
				id: String(111111111111111111n + BigInt(i)),
				user,
				question: "Example",
			},
		);
		expect(admitted).toBe(i < 6);
	}
	emit(message);
	await expect.poll(async () => (await activity())[0]?.id).toBe(message.id);
	expect((await activity())[0]?.state).toBe("limited");
	expect(await activity()).toHaveLength(100);
	expect(faux.state.callCount).toBe(0);
	await server.db.sqlite.run("UPDATE tome_app_discord_exchanges SET at=0");
	expect(
		await records.claim(
			{ ...grant, channel },
			{ room: channel, id: "111111111111111111", user, question: "Old replay" },
		),
	).toBe(false);
	expect(
		await records.claim(
			{ ...grant, channel },
			{ room: channel, id: "823456789012345678", user, question: "New request" },
		),
	).toBe(true);
	expect(await records.claim({ ...grant, channel: user }, { room: user, id: bot, user, question: "Not linked" })).toBe(
		false,
	);
});

it("rejects bad routes, mismatched models, and provider failures without posting error text", async () => {
	const { api, connect, emit, faux, activity, posts, request } = await setup();
	expect((await api(base, { method: "DELETE" })).status).toBe(405);
	expect((await api(detail)).status).toBe(404);
	await connect();
	expect((await api(`${detail}/other`)).status).toBe(404);
	expect((await api(link)).status).toBe(404);
	expect((await api(link, write({ ...grant, model: "missing" }, "PUT"))).status).toBe(409);
	expect((await api(link, write(grant, "PUT"))).status).toBe(200);
	expect((await api(link, write({}))).status).toBe(405);
	faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "very private failure" })]);
	emit(message);
	await expect.poll(async () => (await activity())[0]?.state).toBe("unavailable");
	expect(JSON.stringify(await activity())).not.toContain("very private failure");
	expect(posts).toEqual([]);
	const wait = Promise.withResolvers<Response>();
	request.mockReturnValueOnce(wait.promise);
	const edit = api(detail, write({ token }, "PUT"));
	await expect.poll(() => request.mock.results.at(-1)?.value === wait.promise).toBe(true);
	try {
		expect((await api(detail, { method: "DELETE" })).status).toBe(409);
	} finally {
		wait.resolve(new Response(null, { status: 403 }));
		await edit;
	}
});

it("leaves no bot connected when loading another bot fails during activation", async () => {
	const { api, server, connect } = await setup();
	await connect();
	expect((await api("/api/optional-apps", enable(false))).status).toBe(200);
	const gateway = await import("../server/gateway.js");
	const connected = new Set<string>();
	vi.spyOn(gateway, "listenForMentions").mockImplementation((id) => {
		connected.add(id);
		return {
			state: "online",
			close: () => {
				connected.delete(id);
			},
		};
	});
	const db = server.db.sqlite;
	await db.run("INSERT INTO tome_app_discord_bots SELECT ?,name,token,paused FROM tome_app_discord_bots", user);
	await db.run("INSERT INTO tome_app_discord_links VALUES(?,?,'{')", channel, user);
	expect((await api("/api/optional-apps", enable(true))).status).toBeGreaterThanOrEqual(400);
	expect((await api(base)).status).toBe(404);
	expect(connected.size).toBe(0);
	await db.run("DELETE FROM tome_app_discord_bots WHERE id=?", user);
	expect((await api("/api/optional-apps", enable(true))).status).toBe(200);
	expect([...connected]).toEqual([bot]);
	expect((await api("/api/optional-apps", enable(false))).status).toBe(200);
	expect(connected.size).toBe(0);
});

it("keeps a bot with an unreadable token offline until its owner repairs the credential", async () => {
	const { api, server, connect, bots, request, connections } = await setup();
	await connect();
	await api(link, write(grant, "PUT"));
	await api("/api/optional-apps", enable(false));
	await server.db.sqlite.run("UPDATE tome_app_discord_bots SET token='damaged'");
	const calls = request.mock.calls.length;
	expect((await api("/api/optional-apps", enable(true))).status).toBe(200);
	expect(await bots()).toMatchObject([{ state: "refused", links: [{ channel }] }]);
	expect((await api(`${detail}/guilds`)).status).toBe(409);
	expect(connections()).toBe(1);
	expect(request).toHaveBeenCalledTimes(calls);
	expect((await api(detail, write({ token }, "PUT"))).status).toBe(200);
	await expect.poll(async () => (await bots())[0]?.state).toBe("online");
	expect(connections()).toBe(2);
});

it("blocks stale links if their chosen provider becomes unavailable and never falls back to a private model", async () => {
	const { api, server, connect, emit, activity, posts, faux } = await setup();
	await connect();
	await api(link, write(grant, "PUT"));
	vi.spyOn(server.auth, "resolveModelRef").mockResolvedValue(null);
	emit(message);
	await expect.poll(async () => (await activity())[0]?.state).toBe("unavailable");
	expect(faux.state.callCount).toBe(0);
	expect(posts).toEqual([]);
});

it("pins a model per channel and keeps earlier exchanges out of a different provider", async () => {
	const { server, api, connect, emit, faux, activity } = await setup();
	const other = fauxProvider({ provider: "editorial", models: [{ id: "small", name: "Small", reasoning: false }] });
	server.auth.models.setProvider(other.provider);
	await connect();
	expect((await api(link, write(grant, "PUT"))).status).toBe(200);
	faux.setResponses([fauxAssistantMessage("Lighthouse")]);
	emit(message);
	await expect.poll(async () => (await activity())[0]?.state).toBe("sent");
	let received = "";
	other.setResponses([
		(ctx) => {
			received = JSON.stringify(ctx);
			return fauxAssistantMessage("Shore");
		},
	]);
	expect((await api(link, write({ ...grant, provider: "editorial", model: "small" }, "PUT"))).status).toBe(200);
	emit({ ...message, id: "623456789012345679", content: `<@${bot}> Next` });
	await expect.poll(async () => (await activity())[0]?.answer).toBe("Shore");
	expect(received).toContain("Next");
	expect(received).not.toContain("Lighthouse");
	expect((await activity())[1]?.answer).toBe("Lighthouse");
	expect(faux.state.callCount).toBe(1);
});

it("preserves a saved report and never reissues an unconfirmed Discord reply after a process crash", async () => {
	const { api, server, connect, dataDir, gateway, emit } = await setup();
	await connect();
	expect((await api(link, write(grant, "PUT"))).status).toBe(200);
	await server.runtime.createChannel({ agentId: "agent-tome" });
	expect((await api("/api/optional-apps", write({ name: "saved-reports", enabled: true }))).status).toBe(200);
	const report = await api<{ id: string }>(
		"/api/reports",
		write({
			profileId: "agent-tome",
			name: "Overview",
			automatic: true,
			contains: "",
			days: 0,
			code: 'return {columns:["Count"],rows:[[chats.length]]};',
		}),
	);
	expect(report.status).toBe(201);
	await server.close();
	const address = gateway.address();
	if (!address || typeof address === "string") throw new Error("Missing fixture socket");
	const next = "623456789012345679";
	for (const stage of ["before", "after"]) {
		const child = fork(
			new URL("./reopened-host.mjs", import.meta.url),
			[dataDir, String(address.port), report.data.id, stage],
			{
				execArgv: ["--import", "tsx"],
				stdio: ["ignore", "ignore", "inherit", "ipc"],
				timeout: 20000,
			},
		);
		const exit = once(child, "exit");
		const receive = () =>
			Promise.race([
				once(child, "message"),
				exit.then(() => {
					throw new Error("Discord fixture quit unexpectedly");
				}),
			]);
		try {
			expect((await receive())[0]).toEqual({
				ready: true,
				chats: 1,
				history: stage === "before" ? [] : ["unconfirmed"],
			});
			const receipt = receive();
			emit(message);
			if (stage === "before") {
				expect((await receipt)[0]).toEqual({ sending: message.id });
				child.kill("SIGKILL");
			} else {
				emit({ ...message, id: next });
				expect((await receipt)[0]).toEqual({
					calls: 1,
					history: [
						[next, "sent"],
						[message.id, "unconfirmed"],
					],
				});
				expect((await exit)[0]).toBe(0);
			}
		} finally {
			if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
			await exit;
		}
	}
}, 50000);
