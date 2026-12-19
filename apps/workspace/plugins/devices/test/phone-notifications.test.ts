import { createECDH, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { generateRequestDetails } from "web-push";
import { TomeDb } from "../../../src/storage/database.js";
import { PhoneNotifications, type SendPhonePush } from "../server/phone-notifications.js";
import { SecretBox } from "../../../src/security.js";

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
		const key = createECDH("prime256v1");
		key.generateKeys();
		const sub = {
			endpoint: "https://fcm.googleapis.com/fcm/send/fixture",
			keys: { p256dh: key.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") },
		};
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
		await db.upsertPendingApproval(input);
		await db.upsertPendingApproval(input);
		const discarded = await db.upsertPendingApproval({ ...input, toolCallId: "cancel" });
		await db.decideApproval(discarded.approval.id, "deny");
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
		await db.upsertPendingApproval({ ...input, toolCallId: "expired" });
		await restored.flush();
		expect(await db.sqlite.get("SELECT subscription FROM tome_app_devices WHERE id='phone'")).toEqual({
			subscription: null,
		});
		expect(await db.sqlite.all("SELECT device_id FROM tome_app_notifications")).toEqual([]);
		await restored.unsubscribe("phone");
		await db.upsertPendingApproval({ ...input, toolCallId: "again" });
		await restored.flush();
		expect(captured).toHaveLength(1);
		await restored.close();
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});
