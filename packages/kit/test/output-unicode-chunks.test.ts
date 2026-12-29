import { expect, test } from "vitest";
import { OutputBuffer } from "../src/output.ts";

test.each(["head", "tail"] as const)("%s retention counts split surrogate pairs as one UTF-8 character", (retain) => {
	for (const maxBytes of [0, 3, 4, 5, 6, 7]) {
		const limits = { maxBytes, maxLines: 10, retain };
		const whole = new OutputBuffer(limits);
		whole.push("😀ab");
		whole.end();
		for (const chunks of [
			["\ud83d", "\ude00ab"],
			["\ud83d", "", "\ude00", "a", "b"],
		]) {
			const split = new OutputBuffer(limits);
			for (const chunk of chunks) {
				split.push(chunk);
				split.snapshot();
			}
			split.end();
			expect(split.snapshot()).toEqual(whole.snapshot());
		}
	}
});

test("a trailing high surrogate waits for a following chunk or end", () => {
	const output = new OutputBuffer({ maxBytes: 6, maxLines: 10, retain: "head" });
	expect(output.push("\ud83d")).toBe(false);
	expect(output.snapshot()).toEqual({ text: "", droppedBytes: 0, droppedLines: 0 });
	expect(output.push("\ude00ab")).toBe(true);
	output.end();
	expect(output.snapshot()).toEqual({ text: "😀ab", droppedBytes: 0, droppedLines: 0 });
});

test.each(["head", "tail"] as const)(
	"%s retention flushes unpaired surrogates without joining across byte boundaries",
	(retain) => {
		const output = new OutputBuffer({ maxBytes: 100, maxLines: 10, retain });
		output.push("\ud83d");
		output.push(new Uint8Array([0x61]));
		output.push("\ude00");
		output.push("\ud83d");
		output.end();
		expect(output.snapshot()).toEqual({ text: "\ud83da\ude00\ud83d", droppedBytes: 0, droppedLines: 0 });
	},
);

test("a skipped tail flushes the pending character before accounting for omitted output", () => {
	const output = new OutputBuffer({ maxBytes: 6, maxLines: 10, retain: "tail" });
	output.push("\ud83d");
	output.push("\ude00", { bytes: 1, newlines: 0, endsWithNewline: false });
	output.end();
	expect(output.snapshot()).toEqual({ text: "\ude00", droppedBytes: 4, droppedLines: 0 });
});
