import { expectPresent } from "../../../test/expect-present.ts";
import { afterEach, expect, test, vi } from "vitest";
import {
	characterEnd,
	ownedSlice,
	boundOutput,
	OutputBuffer,
	Progress,
	sanitizeOutput,
	truncateHead,
	truncateHeadOf,
} from "../src/output.ts";

test("stopping progress cancels a pending wall-clock update and prevents later writes", async () => {
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	const write = vi.fn(async () => 1),
		errors: unknown[] = [],
		progress = new Progress(
			write,
			(error) => {
				errors.push(error);
			},
			100,
		);
	try {
		await progress.markAndWait();
		await new Promise<void>((resolve) => setImmediate(resolve));
		progress.mark();
		await progress.stop();
		await progress.markAndWait();
		await vi.advanceTimersByTimeAsync(200);
		expect(write).toHaveBeenCalledOnce();
		expect(errors).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		await progress.stop();
		vi.useRealTimers();
	}
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

test("output byte measurement works in runtimes without the Node Buffer global", async () => {
	vi.resetModules();
	vi.stubGlobal("Buffer", undefined);
	try {
		const { utf8ByteLength } = await import("../src/output.ts");
		for (const [text, bytes] of [
			["", 0],
			["ASCII", 5],
			["aé界🙂z", 11],
			["\ud800a\udc00", 7],
			["\ud800", 3],
			["\ufeff", 3],
		] as const)
			expect(utf8ByteLength(text)).toBe(bytes);
	} finally {
		vi.unstubAllGlobals();
		vi.resetModules();
	}
});

test("sanitization removes complete terminal controls while retaining surrounding text and printable incomplete payloads", () => {
	for (const [input, expected] of [
		["a\x1b[31mred\x1b[0mz", "aredz"],
		["a\x1b[?25lhidden\x1b[?25hz", "ahiddenz"],
		["a\x1b]0;title\x07z", "az"],
		["a\x1b]8;;https://example.invalid\x1b\\link\x1b]8;;\x1b\\z", "alinkz"],
		["a\x1bPpayload\x1b\\z", "az"],
		["a\x1bXpayload\x07z", "az"],
		["a\x1b^payload\x1b\\z", "az"],
		["a\x1b_payload\x07z", "az"],
		["a\x1b(0line\x1b(Bz", "alinez"],
		["a\x1b", "a"],
		["a\x1b[31", "a31"],
		["a\x1b]unfinished", "aunfinished"],
		["a\x00\x08\x0b\x1f\ufff9\ufffa\ufffb\tz\n", "a\tz\n"],
	] as const)
		expect(sanitizeOutput(input), JSON.stringify(input)).toBe(expected);
});

test.each(["head", "tail"] as const)("%s retention honors zero limits and counts an unterminated line", (retain) => {
	for (const limits of [
		{ maxBytes: 0, maxLines: 5 },
		{ maxBytes: 100, maxLines: 0 },
	]) {
		expect(boundOutput("é\nlast", { ...limits, retain })).toEqual({
			text: "",
			bytes: 0,
			droppedBytes: 7,
			droppedLines: 2,
		});
		expect(boundOutput("", { ...limits, retain })).toEqual({ text: "", bytes: 0, droppedBytes: 0, droppedLines: 0 });
	}
});

test("head retention stops on complete line boundaries and accounts for later discarded chunks", () => {
	const output = new OutputBuffer({ maxBytes: 8, maxLines: 2, retain: "head" });
	for (const chunk of ["one\n", "two\n", "three\n", "last"]) output.push(chunk);
	expect(output.snapshot()).toEqual({ text: "one\ntwo\n", droppedBytes: 10, droppedLines: 2 });
	expect(output.storedBytes).toBe(8);
	expect(() => output.push("next", { bytes: 2, newlines: 0, endsWithNewline: false })).toThrow(/tail retention/);
});

test("fractional tail byte limits return the retained slice and exact discarded count", () => {
	expect(boundOutput("abcdef", { maxBytes: 2.5, maxLines: 10, retain: "tail" })).toEqual({
		text: "def",
		bytes: 3,
		droppedBytes: 3,
		droppedLines: 0,
	});
});

test("tail retention keeps complete lines when possible and otherwise keeps whole UTF-8 characters", () => {
	for (const [input, maxBytes, expected] of [
		["aa\nbbb\ncc", 7, "bbb\ncc"],
		["aa\nbbb\ncc", 5, "cc"],
		["é🙂", 3, ""],
		["é🙂", 4, "🙂"],
		["a\n", 1, "\n"],
		["\n", 4, "\n"],
	] as const) {
		const output = new OutputBuffer({ maxBytes, maxLines: 10, retain: "tail" });
		for (const byte of new TextEncoder().encode(input)) {
			output.push(new Uint8Array([byte]));
			output.snapshot();
		}
		output.end();
		expect(output.snapshot().text, JSON.stringify(input)).toBe(expected);
		expect(output.snapshot().droppedBytes).toBe(Buffer.byteLength(input) - Buffer.byteLength(expected));
	}
});

test("empty skip markers retain prior output and an actual skip resets only the retained tail", () => {
	const output = new OutputBuffer({ maxBytes: 20, maxLines: 3, retain: "tail" });
	output.push("before\n");
	output.push("after", { bytes: 0, newlines: 0, endsWithNewline: true });
	expect(output.snapshot()).toEqual({ text: "before\nafter", droppedBytes: 0, droppedLines: 0 });
	output.push("tail\n", { bytes: 10, newlines: 2, endsWithNewline: true });
	expect(output.snapshot()).toEqual({ text: "tail\n", droppedBytes: 22, droppedLines: 3 });
});

test("a failed progress write rejects its callers, reports once and permits a later successful batch", async () => {
	vi.useFakeTimers({ now: 1000 });
	const failure = new Error("Progress write failed"),
		reports: unknown[] = [];
	let writes = 0;
	const progress = new Progress(
		async () => {
			if (++writes === 1) throw failure;
			return 0;
		},
		(error) => reports.push(error),
		25,
	);
	await expect(progress.markAndWait()).rejects.toBe(failure);
	expect(reports).toEqual([failure]);
	const first = progress.markAndWait(),
		second = progress.markAndWait();
	await vi.advanceTimersByTimeAsync(24);
	expect(writes).toBe(1);
	await vi.advanceTimersByTimeAsync(1);
	await Promise.all([first, second]);
	expect(writes).toBe(2);
	expect(reports).toEqual([failure]);
	expect(await progress.stop()).toEqual([]);
});

test("stopping progress cancels its delayed flush and returns pending callers for final persistence", async () => {
	vi.useFakeTimers({ now: 1000 });
	let writes = 0;
	const progress = new Progress(
		async () => {
			writes++;
			return 0;
		},
		() => {},
		100,
	);
	await progress.markAndWait();
	const pending = progress.markAndWait(),
		waiters = await progress.stop();
	await vi.advanceTimersByTimeAsync(1000);
	expect(writes).toBe(1);
	expect(waiters).toHaveLength(1);
	expectPresent(waiters[0]).resolve();
	await pending;
	expect(await progress.stop()).toEqual([]);
});

test("an early progress timer preserves the pending write until its clock reaches the deadline", async () => {
	let now = 200;
	let scheduled: { callback: () => void; delay: number } | undefined;
	const writes: number[] = [];
	const progress = new Progress(
		async () => {
			writes.push(now);
			return 0;
		},
		() => {},
		40,
		{
			now: () => now,
			setTimer: (callback, delay) => {
				scheduled = { callback, delay };
				return () => {
					scheduled = undefined;
				};
			},
		},
	);
	await progress.markAndWait();
	await Promise.resolve();
	const pending = progress.markAndWait();
	expect(scheduled?.delay).toBe(40);
	now = 225;
	scheduled?.callback();
	expect(writes).toEqual([200]);
	expect(scheduled?.delay).toBe(15);
	now = 240;
	scheduled?.callback();
	await pending;
	expect(writes).toEqual([200, 240]);
	await progress.stop();
});

test("evicts complete chunks and keeps the byte and line counters for only the visible tail", () => {
	const buffer = new OutputBuffer({ maxBytes: 4, maxLines: 2, retain: "tail" });
	for (const part of ["one\n", "two\n", "end\n"]) buffer.push(part);
	buffer.end();
	expect(buffer.snapshot()).toMatchObject({ text: "end\n", droppedBytes: 8, droppedLines: 2 });
});

test("clips at complete line boundaries for both streamed prefixes and complete inputs", () => {
	expect(truncateHeadOf("abc\ninc", { bytes: 22, lines: 3 }, { maxBytes: 8 })).toMatchObject({
		content: "abc",
		truncatedBy: "bytes",
		totalBytes: 22,
	});
	expect(truncateHead("abc\nxyz", { maxBytes: 4 })).toMatchObject({ content: "abc", truncatedBy: "bytes" });
});

test.each(["head", "tail"] as const)("%s output releases oversized writes without waiting for a snapshot", (retain) => {
	const limits = { maxBytes: 8192, maxLines: 4, retain };
	for (const payload of ["word".repeat(100000), "🎵".repeat(180000), "a\n".repeat(33000)]) {
		const result = new OutputBuffer(limits);
		result.push("first\n");
		result.push(payload);
		expect(result.storedBytes).toBeLessThanOrEqual(limits.maxBytes + 4);
		result.push("last\n");
		result.end();
		const { text, droppedBytes, droppedLines } = boundOutput(`first\n${payload}last\n`, limits);
		expect(result.snapshot()).toEqual({ text, droppedBytes, droppedLines });
	}
});

test.each(["head", "tail"] as const)("%s output keeps counts over thousands of individual bytes", (retain) => {
	const limits = { maxBytes: 128, maxLines: 5, retain };
	const result = new OutputBuffer(limits);
	const long = `un\nà bientôt 🟢\n${"中".repeat(32)}`.repeat(160);
	for (const n of new TextEncoder().encode(long)) result.push(Uint8Array.of(n));
	result.end();
	const { text, droppedBytes, droppedLines } = boundOutput(long, limits);
	expect(result.snapshot()).toEqual({ text, droppedBytes, droppedLines });
});

test.each([
	{ retain: "tail", maxBytes: 2.5, input: "🌿a", text: "a" },
	{ retain: "tail", maxBytes: 3.5, input: "b🌿", text: "🌿" },
	{ retain: "head", maxBytes: 3.5, input: "🌿a", text: "" },
	{ retain: "head", maxBytes: 4.5, input: "🌿a", text: "🌿" },
	{ retain: "tail", maxBytes: -1, input: "🌿a", text: "" },
	{ retain: "tail", maxBytes: Number.NaN, input: "abc", text: "" },
	{ retain: "head", maxBytes: -1, input: "🌿a", text: "" },
	{ retain: "tail", maxBytes: Infinity, input: "a\nb\nc", text: "c" },
	{ retain: "head", maxBytes: Infinity, input: "a\nb\nc", text: "a\n" },
] as const)("$retain uses whole characters for $input with $maxBytes bytes", ({ retain, maxBytes, input, text }) => {
	const limits = { retain, maxBytes, maxLines: 1.5 };
	const stream = new OutputBuffer(limits);
	for (const part of input) {
		stream.push(part);
		stream.snapshot();
	}
	stream.end();
	const { bytes, ...expected } = boundOutput(input, limits);
	expect(expected.text).toEqual(text);
	expect(bytes).toBe(new TextEncoder().encode(text).length);
	expect(stream.snapshot()).toEqual(expected);
});

test("keeps full Unicode suffixes at the byte boundary and distinguishes exhausted budgets", () => {
	const encoded = new TextEncoder().encode("家");
	expect(characterEnd(encoded, encoded.length)).toBe(encoded.length);
	expect(characterEnd(encoded, 2)).toBe(0);
	expect(ownedSlice("_家", 1)).toBe("家");
	expect(truncateHead("note")).toMatchObject({ content: "note", truncated: false });
	expect(truncateHead("body", { maxLines: 0 })).toMatchObject({
		content: "",
		truncatedBy: "lines",
		firstLineExceedsLimit: false,
	});
	expect(truncateHead("body", { maxLines: 0, maxBytes: 0 })).toMatchObject({
		content: "",
		truncatedBy: "bytes",
		firstLineExceedsLimit: true,
	});
	expect(truncateHead("a\n", { maxLines: 1, maxBytes: 1 })).toMatchObject({ content: "a", truncatedBy: "bytes" });
});
