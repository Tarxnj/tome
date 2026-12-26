import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT } from "../src/context/index.ts";
import { boundOutput, OutputBuffer, Progress, sanitizeOutput, truncateHead, truncateHeadOf } from "../src/output.ts";
import { NativeWatch } from "../src/state/watch.ts";

describe("progress and output delivery", () => {
	it("settles NativeWatch.closed with a failed termination when detach throws during stop()", async () => {
		const boom = new Error("detach failed");
		const reported: unknown[] = [];
		const watch = new NativeWatch<number>(
			1,
			() => {
				throw boom;
			},
			(error) => {
				reported.push(error);
			},
		);
		watch.start(async () => {});
		expect(await watch.stop()).toEqual({ kind: "failed", error: boom });
		expect(await watch.closed).toEqual({ kind: "failed", error: boom });
		expect(reported).toEqual([boom]);
	});

	it("rejects Progress.markAndWait() and reports errors when the write callback throws synchronously", async () => {
		const boom = new Error("sync write failure");
		const reported: unknown[] = [];
		const progress = new Progress(
			() => {
				throw boom;
			},
			(error) => {
				reported.push(error);
			},
			0,
		);
		try {
			await expect(
				Promise.race([
					progress.markAndWait(),
					new Promise((_, reject) => setTimeout(() => reject(new Error("Progress waiter hung")), 100)),
				]),
			).rejects.toBe(boom);
			expect(reported).toEqual([boom]);
		} finally {
			await progress.stop();
		}
	});

	it("does not corrupt OutputBuffer decoder or BOM state when skipped output throws on head retention", () => {
		const buffer = new OutputBuffer({ maxBytes: 1024, maxLines: 10, retain: "head" });
		expect(() =>
			buffer.push(new Uint8Array([0xef, 0xbb]), { bytes: 5, newlines: 0, endsWithNewline: false }),
		).toThrow("Skipped output requires tail retention");
		buffer.push(new Uint8Array([0xef, 0xbb, 0xbf, 0x6f, 0x6b]));
		buffer.end();
		expect(buffer.snapshot().text).toBe("ok");
	});

	it("isolates throwing Progress onError reporters and NativeWatch report callbacks so stop/closed always settle", async () => {
		const progress = new Progress(
			() => Promise.reject(new Error("write failed")),
			() => {
				throw new Error("reporter exploded");
			},
			0,
		);
		await expect(progress.markAndWait()).rejects.toThrow("write failed");
		await expect(progress.stop()).resolves.toEqual([]);

		let detached = 0;
		const watch = new NativeWatch<number>(
			0,
			() => {
				detached++;
			},
			() => {
				throw new Error("watch reporter exploded");
			},
		);
		watch.start(async () => {
			throw new Error("listener exploded");
		});
		watch.advance(1, BACKGROUND_CONTEXT);
		const end = await Promise.race([
			watch.closed,
			new Promise<never>((_, reject) => setTimeout(() => reject(new Error("watch.closed hung")), 100)),
		]);
		expect(end.kind).toBe("listener_error");
		expect(detached).toBe(1);
	});

	it("handles synchronous Progress timers, linear-time sanitizeOutput, and mid-line/zero-limit truncateHeadOf", async () => {
		const input = "\x1b]".repeat(50_000);
		const start = Date.now();
		expect(sanitizeOutput(input)).toBe("");
		expect(Date.now() - start).toBeLessThan(2000);

		let now = 0;
		let writes = 0;
		const progress = new Progress(
			async () => {
				writes++;
				return 0;
			},
			() => {},
			10,
			{
				now: () => now,
				setTimer: (cb) => {
					now += 10;
					cb();
					return () => {};
				},
			},
		);
		await progress.markAndWait();
		await progress.markAndWait();
		expect(writes).toBe(2);
		await progress.stop();

		const head = boundOutput("x".repeat(100), { maxBytes: 50, maxLines: 10, retain: "head" });
		expect(truncateHeadOf(head.text, { lines: 1, bytes: 100 }, { maxBytes: 50, maxLines: 10 })).toMatchObject({
			content: "",
			truncated: true,
			truncatedBy: "bytes",
			outputLines: 0,
			firstLineExceedsLimit: true,
		});
		expect(truncateHead("\n", { maxBytes: 0 })).toMatchObject({
			content: "",
			truncated: true,
			truncatedBy: "bytes",
			outputLines: 0,
			firstLineExceedsLimit: true,
		});
	});

	it("reports truncatedBy bytes in truncateHeadOf when prefix ends on a newline or only a trailing newline exceeds maxBytes", () => {
		expect(truncateHeadOf("hello\n", { lines: 2, bytes: 11 }, { maxBytes: 6, maxLines: 10 }).truncatedBy).toBe(
			"bytes",
		);
		expect(truncateHeadOf("hello\n", { lines: 1, bytes: 6 }, { maxBytes: 5, maxLines: 10 }).truncatedBy).toBe(
			"bytes",
		);
	});
});
