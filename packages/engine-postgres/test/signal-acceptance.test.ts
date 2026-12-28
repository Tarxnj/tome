import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { expect, it, vi } from "vitest";
import { PostgresConversationStore } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

it.each([false, true])("rejects a suppressed buffered signal in a transaction: %s", async (transaction) => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db, { prefix: "buffer_" });
		const changed = vi.fn();
		const stop = store.subscribeCommits(changed);
		const source = store.observationSource(async () => null);
		const revision = async () => (await source.read(BACKGROUND_CONTEXT)).cursor;
		const send = (value = true) =>
			transaction
				? store.transaction((tx) => tx.store.saveSignal("run", "ready", "answer", value))
				: store.saveSignal("run", "ready", "answer", value);
		try {
			const before = await revision();
			await db.exec(`CREATE FUNCTION suppress_signal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
CREATE TRIGGER refuse BEFORE INSERT ON buffer_signals FOR EACH ROW EXECUTE FUNCTION suppress_signal()`);
			await expect(send()).rejects.toThrow(/signal/i);
			expect((await db.query("SELECT * FROM buffer_signals")).rows).toEqual([]);
			expect(await revision()).toEqual(before);
			expect(changed).not.toHaveBeenCalled();
			await db.exec("DROP TRIGGER refuse ON buffer_signals");
			expect(await send()).toBe("delivered");
			expect(changed).toHaveBeenCalledOnce();
			const delivered = await revision();
			expect(delivered).not.toEqual(before);
			expect(await send(false)).toBe("duplicate");
			expect(await revision()).toEqual(delivered);
			expect(changed).toHaveBeenCalledOnce();
			const targets = [{ signal: "ready", key: "answer" }];
			expect(await store.consumeSignal("run", targets)).toEqual({
				kind: "signal",
				signal: "ready",
				key: "answer",
				value: true,
			});
			const consumed = await revision();
			expect(await send(false)).toBe("duplicate");
			expect(await revision()).toEqual(consumed);
			expect(changed).toHaveBeenCalledTimes(2);
			expect(await store.consumeSignal("run", targets)).toBeUndefined();
			await store.close();
			const reopened = await PostgresConversationStore.open(db, { prefix: "buffer_" });
			try {
				expect(await reopened.saveSignal("run", "ready", "answer", false)).toBe("duplicate");
				expect(await reopened.consumeSignal("run", targets)).toBeUndefined();
			} finally {
				await reopened.close();
			}
		} finally {
			stop();
			await store.close();
		}
	});
});
