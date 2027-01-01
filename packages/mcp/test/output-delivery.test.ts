import { expect, it, vi } from "vitest";
import { createMcpOutput, type McpOutputFile, type McpToolCallResult } from "@tome/mcp/client";

const tool = { name: "report", inputSchema: {}, outputSchema: { type: "object" } };
const blob = {
	type: "resource",
	resource: { uri: "daily:figures", blob: "AQID", mimeType: "application/pdf" },
} as const;
const sample = `Start ${"📖".repeat(50)} End`;
const reply: McpToolCallResult = {
	content: [blob, { type: "text", text: sample }, { type: "image", data: "BAU=", mimeType: "image/png" }],
	structuredContent: { total: 4 },
};
const signal = new AbortController().signal;

it("sends a bounded excerpt and keeps the complete original in a host-selected store", async () => {
	const saved: McpOutputFile[] = [];
	const render = createMcpOutput({
		maxTextBytes: 96,
		save: async (file, cancel) => {
			expect(cancel).toBe(signal);
			saved.push(file);
			return `library/${file.kind}`;
		},
	});
	const rendered = await render(tool, reply, { callId: "a", signal });
	expect(saved).toEqual([
		{
			kind: "binary",
			callId: "a",
			index: 0,
			uri: "daily:figures",
			mimeType: "application/pdf",
			bytes: Uint8Array.of(1, 2, 3),
		},
		{
			kind: "text",
			callId: "a",
			text: `[resource daily:figures] (application/pdf)\nSaved: library/binary\n${sample}`,
		},
	]);
	expect(rendered.structuredOutput).toEqual({ total: 4 });
	expect(rendered.output[1]).toEqual(reply.content[2]);
	const first = rendered.output[0];
	if (first?.type !== "text") throw Error("Expected an excerpt");
	expect(Buffer.byteLength(first.text)).toBeLessThanOrEqual(96);
	expect(first.text).toMatch(/^\[resource.*library\/text.* End$/su);
	expect(first.text).not.toContain("�");
	expect(reply.content[1]).toEqual({ type: "text", text: sample });
});

it("preserves media, links and the error flag without invoking storage by default", async () => {
	const image = { type: "resource", resource: { uri: "view:1", blob: "1234", mimeType: "image/png" } } as const;
	const link = { type: "resource_link", uri: "docs:primer", name: "Primer" } as const;
	expect(await createMcpOutput()(tool, { content: [blob, image, link], isError: true })).toEqual({
		output: [
			{ type: "text", text: "[resource daily:figures] (application/pdf)" },
			{ type: "image", data: "1234", mimeType: "image/png" },
			{ type: "text", text: "[Primer] docs:primer" },
		],
		isError: true,
	});
	const render = createMcpOutput({ maxTextBytes: 20 });
	const result = await render(tool, { content: [{ type: "text", text: `start${"👍".repeat(80)}tail` }] });
	expect(result.output[0]).toMatchObject({ text: expect.stringMatching(/^start[^�]*tail$/u) });
	const lines = await render(tool, { content: [{ type: "text", text: "a\n".repeat(3000) }] });
	expect(lines.output).toMatchObject([{ text: expect.stringContaining("…") }]);
	for (const n of [-1, 0, 1.5, Number.MAX_VALUE, NaN])
		expect(() => createMcpOutput({ maxTextBytes: n })).toThrow(RangeError);
});

it("distinguishes storage failures, a declined save and cancellation from the remote tool result", async () => {
	const save = vi.fn().mockRejectedValue(new Error("private store path"));
	const render = createMcpOutput({ save });
	const result = await render(tool, { content: [blob] }, { signal, callId: "job" });
	expect(result.output).toEqual([
		{ type: "text", text: "[resource daily:figures] (application/pdf)\nCould not save attachment." },
	]);
	expect(result.isError).toBe(false);
	const invalid = { ...blob, resource: { uri: "blob:", blob: "*" } };
	await render(tool, { content: [invalid] }, { signal, callId: "job" });
	expect(save).toHaveBeenCalledTimes(1);
	save.mockResolvedValueOnce(undefined);
	const skipped = await render(tool, { content: [blob] }, { signal, callId: "job" });
	expect(skipped.output).toEqual([{ type: "text", text: "[resource daily:figures] (application/pdf)" }]);
	const controller = new AbortController();
	const during = createMcpOutput({
		save: async () => {
			controller.abort(new Error("disconnected"));
			return "unused";
		},
	});
	await expect(during(tool, reply, { callId: "x", signal: controller.signal })).rejects.toThrow("disconnected");
	await expect(during(tool, reply, { callId: "x", signal: controller.signal })).rejects.toThrow("disconnected");
});

it("uses declared text types for embedded bytes and names only the available resource reader", async () => {
	const preview = await createMcpOutput()(tool, {
		content: [{ type: "resource", resource: { uri: "d:invalid", blob: "/w==", mimeType: "text/plain" } }],
	});
	expect(preview.output).toEqual([{ type: "text", text: "[resource d:invalid] (text/plain)" }]);
	const save = vi.fn().mockResolvedValue("files/raw");
	const render = createMcpOutput({ readResourceTool: "library__read_resource", save });
	const encoded = Buffer.from("Page un • 1").toString("base64");
	const result = await render(tool, {
		content: [
			{ type: "resource", resource: { uri: "d:1", mimeType: "Text/Plain; charset=utf-8", blob: encoded } },
			{ type: "resource", resource: { uri: "d:2", mimeType: "application/geo+json", blob: "e30=" } },
			{ type: "resource", resource: { uri: "d:3", mimeType: "text/csv", blob: "/w==" } },
			{ type: "resource", resource: { uri: "d:4", mimeType: "text/csv", blob: "%bad" } },
			{ type: "resource", resource: { uri: "d:5", blob: "AP8=" } },
			{ type: "resource_link", uri: "d:link", name: "Sheet", size: 0, description: "Q1", mimeType: "text/csv" },
		],
	});
	expect(result.output).toEqual([
		{ type: "text", text: "[resource d:1]\nPage un • 1" },
		{ type: "text", text: "[resource d:2]\n{}" },
		{ type: "text", text: "[resource d:3] (text/csv)\nSaved: files/raw" },
		{ type: "text", text: "[resource d:4] (text/csv)\nCould not save attachment." },
		{ type: "text", text: "[resource d:5] (binary)\nSaved: files/raw" },
		{ type: "text", text: "[Sheet] d:link (text/csv, 0 bytes) — Q1\nRead with library__read_resource." },
	]);
	expect(save.mock.calls.map(([saved]) => saved)).toEqual([
		{ kind: "binary", index: 2, uri: "d:3", bytes: Uint8Array.of(255), mimeType: "text/csv" },
		{ kind: "binary", index: 4, uri: "d:5", bytes: Uint8Array.of(0, 255), mimeType: "application/octet-stream" },
	]);
});

it("bounds each excerpt for tiny byte budgets, long save locations and long texts on short lines", async () => {
	const first = async (text: string, maxTextBytes: number) => {
		const result = await createMcpOutput({ maxTextBytes, save: async () => "x".repeat(250) })(tool, {
			content: [{ type: "text", text }],
		});
		const part = result.output[0];
		if (part?.type !== "text") throw Error("Expected text");
		return part.text;
	};
	for (let n = 1; n <= 55; n++) {
		const text = await first("🧪".repeat(100), n);
		expect(Buffer.byteLength(text)).toBeLessThanOrEqual(n);
		expect(text).not.toContain("�");
	}
	const value = await first(`hello\r\n${"a\r\n".repeat(3000)}done`, 25000);
	expect(value.split("\n").length).toBeLessThanOrEqual(2000);
	expect(value).toMatch(/^hello\r\n.*done$/su);
});

it("cancels a pending store without saving subsequent blocks", async () => {
	const waiting = Promise.withResolvers<string>();
	const controller = new AbortController();
	const save = vi.fn(() => waiting.promise);
	const task = createMcpOutput({ save })(tool, { content: [blob, blob] }, { signal: controller.signal });
	expect(save).toHaveBeenCalledTimes(1);
	controller.abort(new Error("closed"));
	await expect(task).rejects.toThrow("closed");
	waiting.resolve("unused");
	expect(save).toHaveBeenCalledTimes(1);
});
