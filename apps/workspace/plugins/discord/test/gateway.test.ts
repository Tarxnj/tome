import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listenForMentions } from "../server/gateway.js";
import { discordApi, verifyBot } from "../server/network.js";

const bot = "123456789012345678";
const room = "723456789012345678";
const event = { op: 0, t: "MESSAGE_CREATE", d: { text: "public example" }, s: 3 };
const token = "fake-bot";
const hello = { op: 10, d: { heartbeat_interval: 2000 } };
const ready = (url = "wss://gateway-us-east1.discord.gg/") => ({
	op: 0,
	s: 2,
	t: "READY",
	d: { session_id: "test", resume_gateway_url: url, user: { id: bot } },
});
const connections: Socket[] = [];

class Socket extends EventEmitter {
	commands: unknown[] = [];
	constructor(readonly url: string) {
		super();
		connections.push(this);
	}
	receive(frame: unknown) {
		this.emit("message", Buffer.from(JSON.stringify(frame)), false);
	}
	send(raw: string) {
		this.commands.push(JSON.parse(raw));
	}
	terminate() {
		this.emit("close", 1006);
	}
}
vi.mock("ws", () => ({
	get WebSocket() {
		return Socket;
	},
}));
function current() {
	const socket = connections.at(-1);
	if (!socket) throw new Error("No socket");
	return socket;
}

beforeEach(() => {
	connections.length = 0;
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});
function listen() {
	vi.useFakeTimers();
	vi.spyOn(Math, "random").mockReturnValue(0.5);
	const receive = vi.fn();
	const session = listenForMentions(bot, token, receive);
	return { session, receive, socket: current() };
}

it("sends only authenticated dispatches and resumes from the last sequence after reconnect", () => {
	const { session, socket, receive } = listen();
	expect(socket.url).toBe("wss://gateway.discord.gg/?v=10&encoding=json");
	expect(session.state).toBe("connecting");
	socket.receive(event);
	socket.receive({ op: "wrong" });
	socket.emit("message", Buffer.alloc(0), true);
	socket.receive(hello);
	expect(socket.commands[0]).toMatchObject({ op: 2, d: { token, intents: 513 } });
	socket.receive(ready());
	socket.receive(event);
	expect(receive.mock.calls).toEqual([[event.d]]);
	socket.receive({ op: 1, d: null });
	expect(socket.commands.at(-1)).toEqual({ op: 1, d: 3 });
	socket.receive({ op: 11, d: null });
	vi.advanceTimersByTime(1000);
	expect(socket.commands.filter((c) => JSON.stringify(c).includes('"op":1,'))).toHaveLength(2);
	socket.receive({ op: 7, d: null });
	expect(session.state).toBe("retrying");
	vi.advanceTimersByTime(1500);
	const next = current();
	expect(next.url).toBe("wss://gateway-us-east1.discord.gg/?v=10&encoding=json");
	next.receive({ ...event, s: 97 });
	expect(receive).toHaveBeenCalledTimes(1);
	next.receive(hello);
	expect(next.commands[0]).toEqual({ op: 6, d: { token, session_id: "test", seq: 3 } });
	const missed = { text: "mention received during disconnect" };
	next.receive({ ...event, s: 4, d: missed });
	expect(receive.mock.calls).toEqual([[event.d], [missed]]);
	next.receive({ op: 0, t: "RESUMED", s: 5, d: {} });
	expect(session.state).toBe("online");
	socket.receive(event);
	expect(receive).toHaveBeenCalledTimes(2);
	next.receive({ op: 9, d: false });
	vi.advanceTimersByTime(5500);
	current().receive(hello);
	expect(current().commands[0]).toMatchObject({ op: 2 });
	current().receive(ready());
	current().emit("close", 4009);
	vi.advanceTimersByTime(5500);
	current().receive(hello);
	expect(current().commands[0]).toMatchObject({ op: 2 });
	session.close();
	expect(vi.getTimerCount()).toBe(0);
});

it.each(["wss://images.discord.gg", "wss://gateway.discord.gg.invalid", "ws://gateway.discord.gg", "wss://a@foo.test"])(
	"never sends a token to an unexpected resume URL %s",
	(url) => {
		const { session, socket } = listen();
		socket.receive(hello);
		socket.receive(ready(url));
		vi.advanceTimersByTime(3000);
		expect(session.state).toBe("retrying");
		vi.advanceTimersByTime(1500);
		expect(current().url).toBe("wss://gateway.discord.gg/?v=10&encoding=json");
		session.close();
	},
);

it("stops reconnecting after a refused identity, a fatal gateway close or explicit shutdown", () => {
	const { session, socket } = listen();
	socket.receive(hello);
	socket.receive({ ...ready(), d: { ...ready().d, user: { id: room } } });
	expect(session.state).toBe("refused");
	const another = listenForMentions(bot, token, vi.fn());
	current().emit("close", 4014);
	expect(another.state).toBe("refused");
	const third = listenForMentions(bot, token, vi.fn());
	current().emit("error", new Error("transport"));
	expect(third.state).toBe("retrying");
	third.close();
	vi.advanceTimersByTime(120000);
	expect(connections).toHaveLength(3);
	expect(vi.getTimerCount()).toBe(0);
});
it("recovers from absent, malformed and duplicate handshakes with backoff", () => {
	const { session } = listen();
	vi.advanceTimersByTime(20_000);
	expect(session.state).toBe("retrying");
	vi.advanceTimersByTime(5500);
	current().emit("message", Buffer.from("{"), false);
	vi.advanceTimersByTime(10500);
	current().receive({ op: 10, d: { heartbeat_interval: 0 } });
	vi.advanceTimersByTime(20500);
	current().receive(hello);
	current().receive(hello);
	expect(connections).toHaveLength(4);
	expect(session.state).toBe("retrying");
	session.close();
});

it("paginates servers, checks thread membership, limits retries and never follows a token redirect", async () => {
	const fetcher = vi.fn<typeof fetch>();
	vi.stubGlobal("fetch", fetcher);
	const { signal } = new AbortController();
	const api = discordApi(token, signal);
	fetcher
		.mockResolvedValueOnce(Response.json({ retry_after: 0.01 }, { status: 429 }))
		.mockResolvedValueOnce(
			Response.json(
				Array.from({ length: 200 }, (_, i) => ({
					id: String(BigInt(room) + BigInt(i)),
					name: "Example",
					private: 1,
				})),
			),
		)
		.mockResolvedValueOnce(Response.json([{ id: bot, name: "Last", extra: true }]));
	const result = await api.guilds();
	expect(result).toHaveLength(201);
	expect(result.at(-1)).toEqual({ id: bot, name: "Last" });
	expect(fetcher.mock.calls[2]?.[0]).toContain("after=723456789012345877");
	expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: "error", headers: { Authorization: "Bot fake-bot" } });
	fetcher.mockResolvedValueOnce(Response.json({ id: room, type: 11, guild_id: room, parent_id: bot }));
	expect(await api.parent(bot, room)).toBeUndefined();
	fetcher.mockResolvedValueOnce(Response.json({ retry_after: 8 }, { status: 429 }));
	await expect(api.reply(room, bot, "answer")).rejects.toMatchObject({ status: 429 });
	fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
	await expect(api.reply(room, bot, "answer")).rejects.toMatchObject({ status: 502 });
	fetcher.mockResolvedValueOnce(Response.json({ id: bot, username: "Person", bot: false }));
	await expect(verifyBot(token, signal)).rejects.toMatchObject({ status: 502 });
	expect(fetcher).toHaveBeenCalledTimes(7);
});
