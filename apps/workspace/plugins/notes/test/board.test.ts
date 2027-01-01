import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { boardWindow } from "../server/board-store.js";
import { json, open } from "./live-notes.js";

const rect = { type: "box", x: -2, y: 1, width: 130, height: 72, color: "mint" };
const add = (shape: object = rect) => ({ id: randomUUID(), version: 0, shape });
const write = (tab: string, { version, token }: { version: number; token: string }, ...changes: object[]) => ({
	tab,
	version,
	token,
	batch: { id: randomUUID(), changes },
});

it("merges independent marks, refuses a stale batch and acknowledges an accepted stroke once across restarts", async () => {
	const { host, id, document, notes, owner, invite, restart } = await open("board");
	const desk = randomUUID(),
		phone = randomUUID();
	const a = add(),
		b = add({
			type: "pen",
			points: [
				[0, 1],
				[10, -20],
			],
			weight: 5,
		}),
		c = add();
	expect((await owner({ tab: desk }, document, "document")).status).toBe(404);
	const friend = await invite("Jo");
	expect((await friend.post({ tab: phone })).status).toBe(404);
	const before = await json(await owner({ tab: desk }));
	await json(await notes({ action: "access", id, revision: 1, access: "edit" }));
	expect((await owner(write(desk, before, c))).status).toBe(409);
	const one = await json(await owner({ tab: desk }));
	const stale = await json(
		await owner({
			tab: desk,
			version: before.version,
			token: before.token,
			pointer: { x: 70, y: 8 },
			draft: a.shape,
		}),
	);
	expect(stale.reset).toBe(true);
	const two = await json(await friend.post({ tab: phone }));
	expect(two.people[0]).not.toHaveProperty("draft");
	expect(two.people[0]).not.toHaveProperty("pointer");
	await json(
		await friend.post({
			tab: phone,
			version: two.version,
			token: two.token,
			pointer: { x: 54, y: 0 },
			draft: b.shape,
		}),
	);
	expect(one).toMatchObject({ id: document, version: 0, agent: "none", items: [], reset: true, access: "edit" });
	expect(two.people).toMatchObject([{ name: "Owner", clientID: one.clientID }]);
	expect((await owner(write(desk, two, a))).status).toBe(409);
	const seen = await json(await owner({ tab: desk, version: one.version, token: one.token }));
	expect(seen.people).toMatchObject([{ name: "Jo", pointer: { x: 54, y: 0 }, draft: b.shape }]);
	const saved = await json(await owner(write(desk, one, a)));
	const second = await json(await friend.post(write(phone, two, b)));
	expect(saved).toMatchObject({
		committed: 1,
		version: 1,
		reset: false,
		items: [{ id: a.id, version: 1, shape: a.shape }],
	});
	expect(second).toMatchObject({ committed: 2, version: 2, items: [{ id: a.id }, { id: b.id }] });
	const edit = write(desk, saved, { ...a, version: 1, shape: { ...rect, x: 42 } });
	expect((await json(await owner(edit))).committed).toBe(3);
	expect((await friend.post(write(phone, second, c, { id: a.id, version: 1 }))).status).toBe(409);
	const isolated = await host.live.runtime.createChannel({ agentId: "agent-tome" });
	expect(
		(
			await host.call(`/api/channels/${isolated.id}/notes?board=${document}`, {
				method: "POST",
				body: JSON.stringify({ tab: desk }),
			})
		).status,
	).toBe(404);
	await restart();
	const ack = await json(await owner(edit));
	expect(ack).toMatchObject({
		committed: 3,
		version: 3,
		people: [],
		items: [{ id: a.id, shape: { x: 42 } }, { id: b.id }],
	});
	expect((await owner({ ...edit, batch: { ...edit.batch, changes: [c] } })).status).toBe(409);
	const all = await json(await owner({ tab: desk }));
	expect(all.items).toHaveLength(2);
	const erased = await json(await owner(write(desk, ack, { id: a.id, version: 3 })));
	expect(erased.items).toEqual([{ id: a.id, order: all.items[0].order, version: 4 }]);
	const again = await json(await owner(write(desk, erased, { ...a, version: 4 })));
	expect(again.items[0].order).toBe(all.items[0].order);
});

it("refuses an overfull batch as a unit, retains retries for the sync window and resets an old tab", async () => {
	const { host, owner, document } = await open("board");
	const desk = randomUUID();
	const base = await json(await owner({ tab: desk }));
	const mark = add();
	expect((await owner(write(desk, base, mark, mark))).status).toBe(400);
	const labels = Array.from({ length: 245 }, () => add({ type: "text", x: 0, y: 0, text: "a".repeat(2048) }));
	expect((await owner(write(desk, base, ...labels))).status).toBe(413);
	expect(await json(await owner({ tab: desk }))).toMatchObject({ version: 0, items: [] });
	const first = write(desk, base, mark);
	const added = await json(await owner(first));
	const tombstone = await json(await owner(write(desk, added, { id: mark.id, version: added.version })));
	let last = tombstone;
	const current = add();
	for (let i = 0; i < boardWindow; i++) {
		last = await json(
			await owner(write(desk, last, { ...current, version: i ? last.version : 0, shape: { ...rect, y: i } })),
		);
	}
	expect((await owner(first)).status).toBe(409);
	const old = await json(await owner({ tab: desk, version: added.version, token: added.token }));
	expect(old).toMatchObject({
		reset: true,
		version: boardWindow + 2,
		items: [{ id: current.id, shape: { y: boardWindow - 1 } }],
	});
	const db = host.live.db.sqlite;
	expect(await db.get("SELECT count(*) AS n FROM tome_app_board_receipts WHERE document=?", document)).toMatchObject({
		n: boardWindow,
	});
	expect(await db.get("SELECT count(*) AS n FROM tome_app_board_items WHERE document=?", document)).toMatchObject({
		n: 1,
	});
}, 30000);

it("keeps viewing, editing and clearing separate and forgets presence after an access change", async () => {
	const { id, document, notes, owner, invite, host } = await open("board");
	const other = await invite("Drew");
	const tab = randomUUID(),
		desk = randomUUID(),
		marker = add();
	await json(await notes({ action: "access", id, revision: 1, access: "read" }));
	const view = await json(await other.post({ tab }));
	expect(view.access).toBe("read");
	expect((await other.post(write(tab, view, marker))).status).toBe(403);
	const cursor = await json(
		await other.post({ tab, version: view.version, token: view.token, draft: marker.shape, pointer: { x: 1, y: 2 } }),
	);
	expect(cursor.access).toBe("read");
	const presence = await json(await owner({ tab: desk }));
	expect(presence.people[0]).not.toHaveProperty("draft");
	expect(presence.people[0].pointer).toEqual({ x: 1, y: 2 });
	await json(await notes({ action: "access", id, revision: 2, access: "edit" }));
	const shared = await json(await other.post({ tab }));
	const draw = await json(await other.post(write(tab, shared, marker)));
	const batch = { id: randomUUID(), clear: true };
	expect((await other.post({ tab, version: 1, token: draw.token, batch })).status).toBe(403);
	const mine = await json(await owner({ tab: desk }));
	expect((await owner({ tab: desk, version: 0, token: mine.token, batch })).status).toBe(409);
	const cleared = await json(await owner({ tab: desk, version: 1, token: mine.token, batch }));
	expect(cleared).toMatchObject({ items: [], version: 2, reset: true });
	expect((await other.post(write(tab, draw, add()))).status).toBe(409);
	await json(await other.post({ tab, pointer: { x: 1, y: 2 } }));
	await json(await notes({ action: "access", id, revision: 3, access: "private" }));
	expect((await other.post({ tab })).status).toBe(404);
	expect((await json(await owner({ tab: desk }))).people).toEqual([]);
	await json(await notes({ action: "remove-document", id, revision: 4, document, version: 2 }));
	expect((await owner({ tab: desk })).status).toBe(404);
	expect(await host.live.db.sqlite.all("SELECT * FROM tome_app_board_receipts")).toEqual([]);
});
