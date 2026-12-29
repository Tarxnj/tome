import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@tome/kit/context";
import { expect, test } from "vitest";
import { outputWindowStart } from "@tome/kit/output";
import { LiveOutputWindow } from "../src/node/command-window.ts";
import { getOrThrow, NodeExecutionEnv } from "../src/index.ts";

test("Node shell honors options.window by skipping excess live output with exact byte and newline accounting", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-shell-window-"));
	const env = new NodeExecutionEnv({ cwd });
	try {
		const expectedLines = Array.from({ length: 2000 }, (_, i) => `line-${i}\n`);
		const expectedText = expectedLines.join("");
		let deliveredBytes = 0;
		let skippedBytes = 0;
		let skippedNewlines = 0;
		let deliveredNewlines = 0;
		let sawSkip = false;
		let tail = "";
		const window = { maxBytes: 200, maxLines: 5, minIntervalMs: 50, bytesPerSecond: 1024 };
		const result = getOrThrow(
			await env.exec(
				[process.execPath, "-e", "for (let i = 0; i < 2000; i++) process.stdout.write(`line-${i}\\n`);"],
				{
					window,
					onOutput(text, _ctx, info) {
						if (info.skipped !== undefined) {
							expect(info.skipped.bytes).toBeGreaterThan(0);
							sawSkip = true;
							skippedBytes += info.skipped.bytes;
							skippedNewlines += info.skipped.newlines;
							tail = "";
							expect(
								Buffer.byteLength(text, "utf8") > window.maxBytes ||
									text.split("\n").length - 1 > window.maxLines,
							).toBe(true);
						}
						deliveredBytes += Buffer.byteLength(text, "utf8");
						deliveredNewlines += text.split("\n").length - 1;
						tail += text;
					},
				},
				context,
			),
		);
		expect(result.exitCode).toBe(0);
		expect(sawSkip).toBe(true);
		expect(deliveredBytes).toBeLessThan(Buffer.byteLength(expectedText, "utf8"));
		expect(deliveredBytes + skippedBytes).toBe(Buffer.byteLength(expectedText, "utf8"));
		expect(deliveredNewlines + skippedNewlines).toBe(2000);
		expect(tail.endsWith(expectedLines.slice(-5).join(""))).toBe(true);
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test("LiveOutputWindow preserves stdout vs stderr attribution when trimming mixed output", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-window-stream-"));
	const env = new NodeExecutionEnv({ cwd });
	try {
		const delivered: { stream: "stdout" | "stderr"; text: string }[] = [];
		const result = getOrThrow(
			await env.exec(
				[
					process.execPath,
					"-e",
					"process.stdout.write('init\\n'); setTimeout(() => { for (let i = 0; i < 60; i++) process.stdout.write(`out-${i}\\n`); process.stderr.write('ERR_TAIL\\n'); }, 5);",
				],
				{
					window: { maxBytes: 120, maxLines: 5, minIntervalMs: 80, bytesPerSecond: 1024 },
					onOutput(text, _ctx, info) {
						delivered.push({ stream: info.stream, text });
					},
				},
				context,
			),
		);
		expect(result.exitCode).toBe(0);
		const stderrText = delivered
			.filter((d) => d.stream === "stderr")
			.map((d) => d.text)
			.join("");
		const stdoutText = delivered
			.filter((d) => d.stream === "stdout")
			.map((d) => d.text)
			.join("");
		expect(stderrText).toContain("ERR_TAIL");
		expect(stderrText).not.toContain("out-5");
		expect(stdoutText).toContain("out-59");
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test.each([
	[0, 0, "hello\n", 6, 1],
	[0, 100, "雪\n🌱\n", 9, 2],
	[100, 0, "🌱", 4, 0],
] as const)(
	"a %i byte, %i line live window accounts for all omitted output",
	async (maxBytes, maxLines, input, bytes, lines) => {
		const env = new NodeExecutionEnv({ cwd: process.cwd() });
		const received: { text: string; bytes: number; lines: number }[] = [];
		try {
			const result = getOrThrow(
				await env.exec(
					[process.execPath, "-e", `process.stdout.write(${JSON.stringify(input)})`],
					{
						window: { maxBytes, maxLines, minIntervalMs: 1000, bytesPerSecond: 1 },
						onOutput(text, _context, { skipped }) {
							received.push({ text, bytes: skipped?.bytes ?? 0, lines: skipped?.newlines ?? 0 });
						},
					},
					context,
				),
			);
			expect(result.exitCode).toBe(0);
			expect(received).toEqual([{ text: "", bytes, lines }]);
		} finally {
			await env.cleanup();
		}
	},
);

test.each([
	[[10, 10], "\n\n"],
	[[0xe2, 0x82], "\ufffd"],
] as const)("flushes a boundary chunk %j before the live window closes", async (data, expected) => {
	const env = new NodeExecutionEnv({ cwd: process.cwd() });
	let output = "";
	try {
		const status = getOrThrow(
			await env.exec(
				[process.execPath, "-e", `process.stdout.write(Buffer.from(${JSON.stringify(data)}))`],
				{
					window: { maxBytes: 100, maxLines: 1, minIntervalMs: NaN, bytesPerSecond: 0 },
					onOutput: (text) => {
						output += text;
					},
				},
				context,
			),
		);
		expect(status.exitCode).toBe(0);
		expect(output).toBe(expected);
	} finally {
		await env.cleanup(context);
	}
});

test("a burst of mixed output keeps its original streams, byte boundary and skipped counts", () => {
	const parts = ["x🌱", "🌱\né", "a\n", "文", "ab\n🦉\n", "\n", "\\", "y\n", "hello"];
	for (const maxLines of [0, 1, 2, 6])
		for (const maxBytes of [0, 1, 3, 4, 8, 12, 20, 128]) {
			const events: { text: string; stream: string; skipped?: unknown }[] = [];
			const w = new LiveOutputWindow(
				{ maxLines, maxBytes, minIntervalMs: 1, bytesPerSecond: 0 },
				(text, stream, skipped) => events.push({ text, stream, ...(skipped && { skipped }) }),
			);
			const all = Buffer.from(parts.join(""));
			const start = outputWindowStart(all, maxBytes, maxLines);
			const streams: string[] = [];
			for (const [i, part] of parts.entries()) {
				const stream = (i & 2) === 0 ? "stdout" : "stderr";
				w.push(part, stream, false);
				streams.push(...Array<string>(Buffer.byteLength(part)).fill(stream));
			}
			w.finish();
			expect(events.map((x) => x.text).join("")).toBe(all.subarray(start).toString());
			expect(events.flatMap(({ text, stream }) => Array<string>(Buffer.byteLength(text)).fill(stream))).toEqual(
				streams.slice(start),
			);
			expect(events.filter((e) => e.skipped).map((e) => e.skipped)).toEqual(
				start === 0
					? []
					: [
							{
								bytes: start,
								newlines: all.subarray(0, start).toString().split("\n").length - 1,
								endsWithNewline: all[start - 1] === 10,
							},
						],
			);
			for (let i = 1; i < events.length; i++) expect(events[i]?.stream).not.toBe(events[i - 1]?.stream);
		}
});
