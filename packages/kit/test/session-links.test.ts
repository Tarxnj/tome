import { expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openNodeSqliteDatabase } from "../src/sqlite/node.ts";
import { linkedSessions, type SessionPeer, type SessionLinkRequest } from "../src/auth/node.ts";
import { ObjectHost } from "../src/objects/host.ts";

type LinkSet = Awaited<ReturnType<typeof linkedSessions>>;
const desk = { id: "stable-desk", address: "desk" };
const mini = { id: "stable-mini", address: "mini" };
const phone = { id: "stable-phone", address: "phone" };
async function network(onTestFinished: (cleanup: () => Promise<void>) => void, now?: () => number) {
	const directory = await mkdtemp(join(tmpdir(), "tome-links-"));
	const hosts = new Map<string, LinkSet>();
	const down = new Set<string>();
	const sent: SessionLinkRequest[] = [];
	const shutdown = new Map<string, () => Promise<void>>();
	onTestFinished(async () => {
		for (const close of shutdown.values()) await close();
		await rm(directory, { recursive: true, force: true });
	});
	async function open(peer: SessionPeer, intercept?: (request: SessionLinkRequest) => unknown) {
		await shutdown.get(peer.id)?.();
		const db = await openNodeSqliteDatabase(join(directory, peer.address));
		const host = new ObjectHost<string>([]);
		const sockets = host.connect("mine");
		const other = host.connect("theirs");
		await db.exec("CREATE TABLE IF NOT EXISTS clients(id TEXT PRIMARY KEY)");
		if (!hosts.has(peer.id)) await db.run("INSERT INTO clients VALUES ('mine'),('theirs')");
		const links = await linkedSessions(db, {
			table: "signout",
			...(now && { now }),
			active: async (tx, id) => !!(await tx.get("SELECT 1 FROM clients WHERE id=?", id)),
			remove: (tx, id) => tx.run("DELETE FROM clients WHERE id=?", id),
			disconnect: (id) => host.revoke((session) => session === id),
			send: async (target, request) => {
				sent.push(request);
				const remote = hosts.get(target.id);
				if (!remote || down.has(target.id)) throw new Error("offline");
				const response = intercept?.(request) ?? (await remote.receive(peer.id, request));
				if (request.op !== "offers" && drop.delete(target.id)) throw new Error("reply lost");
				return response;
			},
		});
		hosts.set(peer.id, links);
		shutdown.set(peer.id, async () => {
			await host.close();
			await db.close();
		});
		return {
			db,
			links,
			sockets,
			other,
			active: async (id = "mine") => !!(await db.get("SELECT 1 FROM clients WHERE id=?", id)),
		};
	}
	const drop = new Set<string>();
	return {
		open,
		sent,
		down,
		drop,
	};
}

it("binds only confirmed sessions on the selected enrollment and never transmits local session IDs", async ({
	onTestFinished,
}) => {
	const { open, sent } = await network(onTestFinished);
	const a = await open(desk),
		b = await open(mini),
		other = await open(phone);
	const offer = await a.links.offer("mine", mini, "My device");
	expect(await b.links.available(desk)).toEqual([offer]);
	expect(await other.links.available(desk)).toEqual([]);
	await expect(other.links.accept("mine", desk, offer.id)).rejects.toThrow();
	expect(await a.links.verify("mine")).toBe(true);
	await b.links.accept("mine", desk, offer.id);
	expect(await a.links.list()).toMatchObject([{ state: "linked", session: "mine", address: "mini" }]);
	expect(await b.links.list()).toMatchObject([{ state: "linked", session: "mine", address: "desk" }]);
	expect(await b.links.available(desk)).toEqual([]);
	await expect(b.links.accept("theirs", desk, offer.id)).rejects.toThrow();
	expect(await b.links.verify("mine")).toBe(true);
	expect(await a.links.withdraw(offer.id)).toBe(false);
	expect(JSON.stringify(sent)).not.toMatch(/mine|theirs/);
	const check = sent.find((item) => item.op === "check");
	if (!check) throw Error("missing confirmation");
	expect(await a.links.receive(phone.id, { ...check, op: "end" })).toEqual({ state: "absent" });
	expect(await a.active()).toBe(true);
	await a.links.revoke("mine");
	expect(a.sockets.signal.aborted).toBe(true);
	expect(b.sockets.signal.aborted).toBe(true);
	expect(other.sockets.signal.aborted).toBe(false);
	expect(b.other.signal.aborted).toBe(false);
	expect(await b.active()).toBe(false);
	expect(await b.links.verify("mine")).toBe(false);
	await a.links.revoke("mine");
	expect(await a.links.list()).toEqual([]);
	expect(await b.links.list()).toEqual([]);
});

it("keeps a sign-out after a restart, checks before reconnect, and closes other routes without a cycle", async ({
	onTestFinished,
}) => {
	const { open, down } = await network(onTestFinished);
	const a = await open(desk),
		b = await open(mini),
		c = await open(phone);
	await b.links.accept("mine", desk, (await a.links.offer("mine", mini, "iPad")).id);
	await c.links.accept("mine", mini, (await b.links.offer("mine", phone, "iPad")).id);
	down.add(mini.id);
	await a.links.revoke("mine");
	expect(await b.active()).toBe(true);
	const a2 = await open(desk);
	down.add(desk.id);
	await expect(b.links.verify("mine")).rejects.toThrow();
	expect(await b.active()).toBe(true);
	expect(b.sockets.signal.aborted).toBe(true);
	expect(await b.links.verify("theirs")).toBe(true);
	down.clear();
	expect(await b.links.verify("mine")).toBe(false);
	await b.links.reconcile();
	expect(await c.active()).toBe(false);
	await a2.links.reconcile();
	expect(await a2.links.list()).toEqual([]);
});

it.for(["reconcile", "verify", "peer"] as const)(
	"finishes a pending sign-out after restoring an older session record with %s recovery first",
	async (first, { onTestFinished }) => {
		const { open, down } = await network(onTestFinished);
		const a = await open(desk);
		const b = await open(mini);
		const invite = await a.links.offer("mine", mini, "Tablet");
		await b.links.accept("mine", desk, invite.id);
		down.add(mini.id);
		expect(await a.links.revoke("mine")).toEqual({ pending: 1 });
		// Simulate a partial recovery of the local session table. The sign-out log is newer.
		await a.db.run("INSERT INTO clients VALUES ('mine')");
		const resumed = await open(desk);
		down.clear();
		if (first === "peer") expect(await b.links.revoke("mine")).toEqual({ pending: 0 });
		if (first === "verify") expect(await resumed.links.verify("mine")).toBe(false);
		expect(await resumed.links.reconcile()).toEqual({ pending: 0 });
		expect(resumed.sockets.signal.aborted).toBe(true);
		expect(await resumed.active()).toBe(false);
		expect(await resumed.links.verify("theirs")).toBe(true);
		expect(await b.active()).toBe(false);
		expect(await b.links.verify("theirs")).toBe(true);
	},
);

it("disconnects without contacting the peer if a stored link is incomplete", async ({ onTestFinished }) => {
	const { open, sent } = await network(onTestFinished);
	const a = await open(desk);
	const b = await open(mini);
	const invite = await a.links.offer("mine", mini, "Phone");
	await b.links.accept("mine", desk, invite.id);
	await a.db.run("UPDATE signout SET binding=NULL");
	const before = sent.length;
	expect(await a.links.reconcile()).toEqual({ pending: 1 });
	expect(a.sockets.signal.aborted).toBe(true);
	expect(a.other.signal.aborted).toBe(false);
	expect(sent).toHaveLength(before);
});

it("retries a lost confirmation and an unacknowledged sign-out after restart", async ({ onTestFinished }) => {
	const { open, drop } = await network(onTestFinished);
	const a = await open(desk),
		b = await open(mini);
	const invite = await a.links.offer("mine", mini, "iPad");
	drop.add(desk.id);
	await expect(b.links.accept("mine", desk, invite.id)).rejects.toThrow();
	const b2 = await open(mini);
	await b2.links.reconcile();
	expect(await b2.links.list()).toMatchObject([{ state: "linked" }]);
	drop.add(desk.id);
	await b2.links.revoke("mine");
	expect(await a.active()).toBe(false);
	expect(await a.active("theirs")).toBe(true);
	const b3 = await open(mini);
	await b3.links.reconcile();
	expect(await b3.links.list()).toEqual([]);
});

it("reports an unacknowledged sign-out discovered during reconciliation and retries it after restart", async ({
	onTestFinished,
}) => {
	const { open, down, drop } = await network(onTestFinished);
	const issuer = await open(desk);
	const linked = await open(mini, (request) => {
		if (request.op === "end") drop.add(desk.id);
	});
	await linked.links.accept("mine", desk, (await issuer.links.offer("mine", mini, "Tablet")).id);
	down.add(mini.id);
	expect(await issuer.links.revoke("mine")).toEqual({ pending: 1 });
	down.clear();

	const result = await linked.links.reconcile();
	expect(await linked.active()).toBe(false);
	expect(await linked.links.list()).toMatchObject([{ state: "ending" }]);
	expect(result).toEqual({ pending: 1 });
	const restarted = await open(mini);
	expect(await restarted.links.reconcile()).toEqual({ pending: 0 });
	expect(await restarted.links.list()).toEqual([]);
	expect(await restarted.active("theirs")).toBe(true);
});

it("finishes a confirmed sign-out before reconciliation returns when another peer is offline", async ({
	onTestFinished,
}) => {
	const { open, down } = await network(onTestFinished);
	const a = await open(desk);
	const b = await open(mini);
	const c = await open(phone);
	await b.links.accept("mine", desk, (await a.links.offer("mine", mini, "Tablet")).id);
	await b.links.accept("mine", phone, (await c.links.offer("mine", mini, "Tablet")).id);
	down.add(desk.id);
	down.add(phone.id);
	expect(await b.links.reconcile()).toEqual({ pending: 1 });
	expect(await b.active()).toBe(true);

	down.delete(desk.id);
	down.add(mini.id);
	await a.links.revoke("mine");
	down.delete(mini.id);

	expect(await b.links.reconcile()).toEqual({ pending: 1 });
	expect(await b.active()).toBe(false);
	expect(await b.links.list()).toMatchObject([{ peer: phone.id, state: "ending" }]);
	down.clear();
	expect(await b.links.reconcile()).toEqual({ pending: 0 });
	expect(await c.active()).toBe(false);
});

it("requires a new pairing if the issuer signed out during a lost confirmation", async ({ onTestFinished }) => {
	const { open, drop, down } = await network(onTestFinished);
	const issuer = await open(desk);
	const linked = await open(mini);
	const ticket = await issuer.links.offer("mine", mini, "Tablet");
	drop.add(desk.id);
	await expect(linked.links.accept("mine", desk, ticket.id)).rejects.toThrow("reply lost");
	down.add(mini.id);
	expect(await issuer.links.revoke("mine")).toEqual({ pending: 1 });
	down.clear();
	const restarted = await open(mini);
	expect(await restarted.links.verify("mine")).toBe(false);
	expect(await restarted.active()).toBe(false);
	expect(await restarted.links.verify("theirs")).toBe(true);
	expect(await issuer.links.list()).toEqual([]);
});

it("excludes expired, cancelled and unknown offers and ignores malformed requests", async ({ onTestFinished }) => {
	let time = 1000;
	const { open } = await network(onTestFinished, () => time);
	const a = await open(desk),
		b = await open(mini);
	const invite = await a.links.offer("mine", mini, "Tablet");
	expect(await a.links.withdraw(invite.id)).toBe(true);
	await expect(b.links.accept("mine", desk, invite.id)).rejects.toThrow();
	await expect(a.links.offer("gone", mini, "Test")).rejects.toThrow();
	const second = await a.links.offer("mine", mini, "Phone");
	time += 600001;
	expect(await a.links.list()).toEqual([]);
	expect(await b.links.available(desk)).toEqual([]);
	await expect(b.links.accept("mine", desk, second.id)).rejects.toThrow();
	await expect(a.links.receive(mini.id, { op: "end", session: "mine" })).rejects.toThrow();
	expect(await a.active()).toBe(true);
});

it("keeps an interrupted join from activating after the second owner signed out", async ({ onTestFinished }) => {
	const { open } = await network(onTestFinished);
	const a = await open(desk);
	const ticket = await a.links.offer("mine", mini, "Tablet");
	const binding = "dfcd002f-a0bf-418d-806b-d0672143dcb4";
	const delayed = { op: "check", id: ticket.id, binding };
	await a.links.receive(mini.id, { ...delayed, op: "end" });
	expect(await a.links.receive(mini.id, delayed)).toEqual({ state: "absent" });
	expect(await a.active()).toBe(true);
	expect(await a.links.list()).toEqual([]);
});

it("traces a linked sign-out through a third host before acknowledging it, including cyclic links", async ({
	onTestFinished,
}) => {
	const { open } = await network(onTestFinished);
	const a = await open(desk),
		b = await open(mini),
		c = await open(phone);
	await b.links.accept("mine", desk, (await a.links.offer("mine", mini, "Desk")).id);
	await c.links.accept("mine", mini, (await b.links.offer("mine", phone, "Server")).id);
	await a.links.revoke("mine");
	expect(await c.active()).toBe(false);
	expect(await b.links.list()).toEqual([]);
	await b.links.accept("theirs", desk, (await a.links.offer("theirs", mini, "Desk")).id);
	await c.links.accept("theirs", mini, (await b.links.offer("theirs", phone, "Server")).id);
	await a.links.accept("theirs", phone, (await c.links.offer("theirs", desk, "Phone")).id);
	await Promise.all([a.links.revoke("theirs"), b.links.revoke("theirs")]);
	expect(await c.active("theirs")).toBe(false);
	for (const node of [a, b, c]) expect(await node.links.list()).toEqual([]);
});
it("keeps stale joins separate from a valid link while offers expire", async ({ onTestFinished }) => {
	let time = 1000;
	const { open } = await network(onTestFinished, () => time);
	const a = await open(desk);
	const b = await open(mini, (req) => {
		if (req.op === "check") time += 600001;
	});
	const ticket = await a.links.offer("mine", mini, "Watch");
	await expect(a.links.offer("mine", mini, "Other")).rejects.toThrow();
	await expect(a.links.offer("theirs", mini, "")).rejects.toThrow();
	await expect(b.links.accept("gone", desk, ticket.id)).rejects.toThrow();
	await expect(b.links.accept("theirs", desk, ticket.id)).rejects.toThrow();
	expect(await b.links.list()).toEqual([]);
	expect(await b.active("theirs")).toBe(true);
	const pending = await b.links.offer("mine", desk, "Watch");
	const second = await a.links.offer("theirs", mini, "Phone");
	await expect(b.links.accept("mine", desk, second.id)).rejects.toThrow();
	expect(await b.links.withdraw(pending.id)).toBe(true);
	const binding = "dfcd002f-a0bf-418d-806b-d0672143dcb4";
	await a.db.run("DELETE FROM clients WHERE id='theirs'");
	expect(await a.links.receive(mini.id, { op: "check", id: second.id, binding })).toEqual({ state: "absent" });
	expect(await a.links.reconcile()).toEqual({ pending: 0 });
	expect(await a.links.list()).toEqual([]);
});
it("rejects unconfirmed responses and retries incomplete sign-outs", async ({ onTestFinished }) => {
	const { open, down } = await network(onTestFinished);
	const a = await open(desk);
	const ticket = await a.links.offer("mine", mini, "Watch");
	let reply: unknown = { offers: [ticket], bogus: 1 };
	const b = await open(mini, () => reply);
	await expect(b.links.available(desk)).rejects.toThrow(/confirm/);
	reply = undefined;
	await b.links.accept("mine", desk, ticket.id);
	expect(
		await a.links.receive(mini.id, { op: "end", id: ticket.id, binding: "dfcd002f-a0bf-418d-806b-d0672143dcb4" }),
	).toEqual({ state: "absent" });
	reply = { state: "unknown" };
	expect(await b.links.reconcile()).toEqual({ pending: 1 });
	expect(b.sockets.signal.aborted).toBe(true);
	expect(await b.active()).toBe(true);
	reply = { state: "active" };
	expect(await b.links.revoke("mine")).toEqual({ pending: 1 });
	expect(await a.active()).toBe(true);
	reply = undefined;
	down.add(desk.id);
	expect(await b.links.reconcile()).toEqual({ pending: 1 });
	down.clear();
	expect(await b.links.reconcile()).toEqual({ pending: 0 });
	expect(await a.active()).toBe(false);
	expect(await b.links.reconcile()).toEqual({ pending: 0 });
});

it("does not report a link as accepted if sign-out won while the response was in flight", async ({
	onTestFinished,
}) => {
	const { open } = await network(onTestFinished);
	const a = await open(desk);
	const offer = await a.links.offer("mine", mini, "Watch");
	const b = await open(mini, (request) => {
		if (request.op !== "check") return undefined;
		return a.links.receive(mini.id, request).then(async (reply) => {
			await a.links.revoke("mine");
			return reply;
		});
	});
	const joining = b.links.accept("mine", desk, offer.id);
	await expect(joining).rejects.toThrow(/available/);
	expect(await b.active()).toBe(false);
	expect(await a.active()).toBe(false);
	expect(await b.links.list()).toEqual([]);
});
