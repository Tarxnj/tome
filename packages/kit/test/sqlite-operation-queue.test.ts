import { expect, test } from "vitest";
import { OperationQueue } from "../src/sqlite/operation-queue.ts";

test.each(["run", "runAsync", "hold"] as const)(
	"a synchronous failure in %s rejects its promise and leaves later operations usable",
	async (method) => {
		const queue = new OperationQueue(),
			failure = new Error("The operation failed before producing a promise");
		const order: string[] = [];
		const pending = queue[method](() => {
			order.push("failed");
			throw failure;
		});
		const following = queue.run(() => {
			order.push("following");
			return 42;
		});
		await expect(pending).rejects.toBe(failure);
		expect(await following).toBe(42);
		expect(order).toEqual(["failed", "following"]);
		expect(await queue.runAsync(async () => 43)).toBe(43);
	},
);

test("queued reads cannot overtake an admitted transaction even when it rejects", async () => {
	const queue = new OperationQueue(),
		release = Promise.withResolvers<void>();
	const failure = new Error("The transaction rolled back"),
		order: string[] = [];
	const transaction = queue.runAsync(async () => {
		order.push("transaction");
		await release.promise;
		throw failure;
	});
	const read = queue.run(() => {
		order.push("read");
		return "saved";
	});
	const update = queue.hold(async () => {
		order.push("update");
		return "updated";
	});
	const rejected = expect(transaction).rejects.toBe(failure);
	try {
		await Promise.resolve();
		expect(order).toEqual(["transaction"]);
		release.resolve();
		await rejected;
		expect(await read).toBe("saved");
		expect(await update).toBe("updated");
		expect(order).toEqual(["transaction", "read", "update"]);
	} finally {
		release.resolve();
		await Promise.allSettled([transaction, read, update]);
	}
});

test("a result that throws during promise detection does not block the queue", async () => {
	const queue = new OperationQueue();
	const failure = new Error("Unavailable result");
	const value = new Proxy(
		{},
		{
			has() {
				throw failure;
			},
		},
	);
	const answer = queue.run(() => value);
	await expect(answer).rejects.toBe(failure);
	expect(await queue.run(() => "next")).toBe("next");
});
