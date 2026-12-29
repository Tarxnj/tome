import { expect, it, vi } from "vitest";
import { openNodeSqliteDatabase } from "../src/sqlite/node.ts";
import { invitationLinks, credentialHash } from "../src/auth/node.ts";

it("consumes a capped link once per committed join and stores no raw secrets", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const links = invitationLinks("access_links");
	try {
		await db.exec(links.schema);
		const issued = await links.issue(db, { id: "sample", lifetimeMs: 60000, maxUses: 2 });
		const request = { id: issued.id, token: issued.token, sessionLifetimeMs: 120000 };
		const row = await db.get<{ token_hash: string }>("SELECT token_hash FROM access_links");
		expect(row?.token_hash).toBe(credentialHash(issued.token));
		expect(JSON.stringify(await links.get(db, issued.id))).not.toContain(issued.token);
		await expect(
			links.redeem(db, request, async () => {
				throw new Error("could not save");
			}),
		).rejects.toThrow("could not save");
		const wrong = await links.redeem(db, { ...request, token: "unknown" }, async () => 0);
		expect(wrong).toBeUndefined();
		const responses = await Promise.all(
			Array.from({ length: 4 }, () => links.redeem(db, request, async (_tx, access) => access)),
		);
		const successes = responses.filter((x) => x !== undefined);
		expect(successes.map((x) => x.value.use)).toEqual([1, 2]);
		for (const x of successes) expect(credentialHash(x.session)).toBe(x.value.hash);
		expect(new Set(successes.map((x) => x.session)).size).toBe(2);
		expect(await links.get(db, issued.id)).toMatchObject({ uses: 2, maxUses: 2, revoked: false });
		await links.revoke(db, issued.id);
		await links.revoke(db, issued.id);
		expect(await links.get(db, issued.id)).toMatchObject({ revoked: true });
	} finally {
		await db.close();
	}
});

it("checks expiration after a queued write obtains the transaction", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const links = invitationLinks("team");
	const clock = vi.spyOn(Date, "now").mockReturnValue(5000);
	try {
		await db.exec(links.schema);
		const invite = await links.issue(db, { id: "shared", lifetimeMs: 1 });
		const gate = Promise.withResolvers<void>();
		const entered = Promise.withResolvers<void>();
		const queued = db.transaction(async () => {
			entered.resolve();
			await gate.promise;
		});
		await entered.promise;
		const attempt = links.redeem(db, { ...invite, sessionLifetimeMs: 2000 }, async () => 1);
		clock.mockReturnValue(5001);
		gate.resolve();
		await queued;
		expect(await attempt).toBeUndefined();
	} finally {
		clock.mockRestore();
		await db.close();
	}
});

it("admits only bounded invitations with a usable identifier and an integer lifetime", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const links = invitationLinks("links");
	try {
		await db.exec(links.schema);
		for (const invalid of [
			{ id: "" },
			{ id: " " },
			{ id: "invite\0key" },
			{ id: "i".repeat(129) },
			{ maxUses: 0 },
			{ maxUses: 1001 },
			{ maxUses: 1.1 },
			{ lifetimeMs: 0.00001 },
		]) {
			await expect(links.issue(db, { id: "sample", lifetimeMs: 500, ...invalid })).rejects.toThrow(RangeError);
		}
		expect(await links.get(db, "sample")).toBeUndefined();
		const issued = await links.issue(db, { id: "sample", lifetimeMs: 500, maxUses: 1000 });
		expect(await links.get(db, issued.id)).toMatchObject({ uses: 0, maxUses: 1000, revoked: false });
	} finally {
		await db.close();
	}
});
