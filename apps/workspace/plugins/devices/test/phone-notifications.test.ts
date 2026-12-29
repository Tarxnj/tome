import { createECDH, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PhoneAccess } from "../server/phone-access.js";
import { startServer, openEventsWs } from "../../../test/host/fixtures/test-server.js";
import { expect, it, vi } from "vitest";
import { generateRequestDetails, sendNotification } from "web-push";
import { TomeDb } from "../../../src/storage/database.js";
import { PhoneNotifications, type SendPhonePush } from "../server/phone-notifications.js";
import { SecretBox } from "../../../src/security.js";

function subscription() {
	const key = createECDH("prime256v1");
	key.generateKeys();
	return {
		endpoint: "https://fcm.googleapis.com/fcm/send/fixture",
		keys: { p256dh: key.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") },
	};
}

async function queuedPush(send: SendPhonePush) {
	const { server, dataDir } = await startServer();
	const db = server.db.sqlite;
	const push = await PhoneNotifications.open(db, new SecretBox(dataDir), "mailto:owner@example.test", send);
	await db.run(
		"INSERT INTO tome_app_devices(id,name,session_hash,created_at,expires) VALUES('phone','Phone','hash','today',?)",
		Date.now() + 60_000,
	);
	await push.subscribe("phone", subscription());
	await db.run(
		"INSERT INTO tome_app_notifications(device_id,event_id,channel_id,kind) VALUES('phone','call','chat','approval')",
	);
	const queue = () => db.all("SELECT event_id, attempts, next_attempt FROM tome_app_notifications");
	return { push, queue };
}

it("stops a stalled push during shutdown and keeps the notification queued", async () => {
	const listener = createServer();
	let remote: Socket | undefined;
	try {
		listener.listen(0, "127.0.0.1");
		await once(listener, "listening");
		const address = listener.address();
		if (!address || typeof address === "string") throw new Error("Expected a loopback listener");
		const endpoint = `https://127.0.0.1:${address.port}/push`;
		const { push, queue } = await queuedPush((sub, text, opts) => sendNotification({ ...sub, endpoint }, text, opts));
		const connected = once(listener, "connection", { signal: AbortSignal.timeout(3000) });
		const sending = push.flush();
		const [socket] = await connected;
		remote = socket;
		socket.resume();
		const closed = once(socket, "close", { signal: AbortSignal.timeout(3000) });
		await Promise.all([push.close(), sending, closed]);
		expect(await queue()).toEqual([{ event_id: "call", attempts: 0, next_attempt: 0 }]);
	} finally {
		remote?.destroy();
		listener.close();
	}
});

it("retries a push when the service never finishes its reply and ignores the late result", async () => {
	const started = Promise.withResolvers<void>();
	const reply = Promise.withResolvers<Awaited<ReturnType<SendPhonePush>>>();
	const { push, queue } = await queuedPush(() => {
		started.resolve();
		return reply.promise;
	});
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	try {
		const delivery = push.flush();
		await started.promise;
		await vi.advanceTimersByTimeAsync(8000);
		const timeout = AbortSignal.timeout(1000);
		await Promise.race([delivery, new Promise((done) => timeout.addEventListener("abort", done))]);
		expect(timeout.aborted).toBe(false);
		reply.resolve({ statusCode: 201, headers: {}, body: "" });
		await push.close();
		expect(await queue()).toEqual([{ event_id: "call", attempts: 1, next_attempt: Date.now() + 10_000 }]);
	} finally {
		vi.useRealTimers();
		reply.resolve({ statusCode: 201, headers: {}, body: "" });
		await push.close();
	}
});

it("recovers a queued phone notification, encrypts it and opens the associated chat", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-notices-"));
	let db = await TomeDb.open(dir);
	const secrets = new SecretBox(dir);
	const captured: Array<{ title: string; path: string; tag: string }> = [];
	let fail = true;
	let expired = false;
	const send: SendPhonePush = async (sub, text, opts) => {
		if (typeof text !== "string") throw new Error("Expected a JSON notification payload");
		const req = generateRequestDetails(sub, text, opts);
		expect(req.headers["Content-Encoding"]).toBe("aes128gcm");
		expect(req.body).toBeInstanceOf(Buffer);
		expect(req.body?.includes(Buffer.from("tome needs your approval"))).toBe(false);
		if (fail) throw new Error("Offline");
		if (expired) throw Object.assign(new Error("Gone"), { statusCode: 410 });
		captured.push(JSON.parse(String(text)));
		return { statusCode: 201, headers: {}, body: "" };
	};
	try {
		const push = await PhoneNotifications.open(db.sqlite, secrets, "mailto:owner@example.test", send);
		await db.sqlite.run(
			"INSERT INTO tome_app_devices(id,name,session_hash,created_at,expires) VALUES('phone','Phone','hash','today',?)",
			Date.now() + 60_000,
		);
		const sub = subscription();
		await expect(push.subscribe("phone", { ...sub, endpoint: "https://example.test/push" })).rejects.toThrow();
		await push.subscribe("phone", sub);
		const input = {
			runId: "sample",
			channelId: "ch-brief",
			agentId: "agent-tome",
			toolCallId: "send",
			toolName: "mail",
			args: { recipient: "private@example.test" },
			argsHash: "a",
			scope: "send",
			reason: "User review",
		};
		await db.approvals.request(input);
		await db.approvals.request(input);
		const discarded = await db.approvals.request({ ...input, toolCallId: "cancel" });
		await db.approvals.decide(discarded.approval.id, "deny");
		await push.flush();
		expect(captured).toHaveLength(0);
		await push.close();
		await db.close();
		db = await TomeDb.open(dir);
		const restored = await PhoneNotifications.open(db.sqlite, secrets, "mailto:owner@example.test", send);
		expect(restored.publicKey).toBe(push.publicKey);
		await db.sqlite.run("UPDATE tome_app_notifications SET next_attempt=0");
		fail = false;
		await restored.flush();
		await restored.flush();
		expect(captured).toEqual([
			{ title: "tome needs your approval", path: "/channel/ch-brief", tag: expect.any(String) },
		]);
		expired = true;
		await db.approvals.request({ ...input, toolCallId: "expired" });
		await restored.flush();
		expect(await db.sqlite.get("SELECT subscription FROM tome_app_devices WHERE id='phone'")).toEqual({
			subscription: null,
		});
		expect(await db.sqlite.all("SELECT device_id FROM tome_app_notifications")).toEqual([]);
		await restored.unsubscribe("phone");
		await db.approvals.request({ ...input, toolCallId: "again" });
		await restored.flush();
		expect(captured).toHaveLength(1);
		await restored.close();
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it.each(["revoked", "unavailable"])("disconnects an opening phone socket if the pairing is %s", async (state) => {
	const { server, dataDir } = await startServer();
	const db = server.db.sqlite;
	const secrets = new SecretBox(dataDir);
	const origin = "https://mini.example.test";
	await expect(PhoneAccess.open(db, secrets, { origin: `${origin}/extra` })).rejects.toThrow("without a path");
	await expect(PhoneAccess.open(db, secrets, { origin, pushContact: "mailto:nobody" })).rejects.toThrow(
		"TOME_PUSH_CONTACT",
	);
	const phone = await PhoneAccess.open(db, secrets, { origin });
	const { ws } = await openEventsWs(server);
	const get = vi.spyOn(db, "get");
	if (state === "unavailable") get.mockRejectedValueOnce(new Error("read failed"));
	try {
		const closed = new Promise<void>((resolve) => ws.once("close", () => resolve()));
		phone.track(ws, "phone");
		await closed;
		expect(get).toHaveBeenCalledWith(expect.stringContaining("expires"), "phone");
	} finally {
		get.mockRestore();
		ws.terminate();
		await phone.notifications.close();
	}
});
it("reports a failed queue read without details and retries on the next poll", async () => {
	const { server, dataDir } = await startServer();
	const db = server.db.sqlite;
	const push = await PhoneNotifications.open(db, new SecretBox(dataDir), "https://mini.example.test");
	vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const read = vi.spyOn(db, "all").mockRejectedValueOnce(new Error("private database details"));
	try {
		push.start();
		push.start();
		await vi.advanceTimersByTimeAsync(5000);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("Retrying"));
		expect(JSON.stringify(warn.mock.calls)).not.toContain("private database details");
		await vi.advanceTimersByTimeAsync(5000);
		await push.close();
		await vi.advanceTimersByTimeAsync(5000);
		expect(read.mock.calls.filter(([sql]) => sql.includes("tome_app_notifications"))).toHaveLength(2);
	} finally {
		await push.close();
		warn.mockRestore();
		read.mockRestore();
		vi.useRealTimers();
	}
});
