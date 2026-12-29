import { PassThrough } from "node:stream";
import { setImmediate as tick } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { CodemodeSandbox } from "@tome/codemode";
import {
	launchTerminal,
	launchTerminalExtension,
	terminalImage,
	terminalMarkdown,
	renderTerminalContent,
	terminalWidth,
	parseTerminalMouse,
	type TerminalScreen,
} from "@tome/kit/terminal";
import { terminal } from "./fixtures/terminal.ts";

const png = Uint8Array.from(
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l3cAAAAASUVORK5CYII=",
		"base64",
	),
);

it("renders Markdown structure and safe styles without accepting terminal controls or fetching links", () => {
	const markdown = terminalMarkdown(
		"# Build\n\n**Ready** and `npm test`\n- [x] Done\n> Quote\n```ts\nconst n = 1;\n```\n[Guide](https://example.test/help)\n[bad](javascript:alert(1))\n![chart](https://example.test/chart.png)\n\x1b]52;c;c2VjcmV0\x07",
	);
	const plain = renderTerminalContent([markdown], 24).join("\n");
	expect(plain).toContain("Build");
	expect(plain).toContain("Ready and npm test");
	expect(plain).toContain("• [x] Done");
	expect(plain).toContain("│ Quote");
	expect(plain).toContain("  const n = 1;");
	expect(plain).toContain("[Image: chart]");
	expect(plain).not.toContain("\x1b");
	expect(plain).not.toMatch(/javascript:|c2VjcmV0/);
	const color = renderTerminalContent([markdown], 24, { color: true });
	expect(color.join("\n")).toContain("\x1b[1m");
	for (const line of color) expect(terminalWidth(line)).toBeLessThanOrEqual(24);
});

it("wraps wide Markdown and formats tables at narrow sizes", () => {
	const body = terminalMarkdown("## 家👩‍💻\n| Name | Count |\n| --- | ---: |\n| Long item | 12 |\n\n**家👩‍💻é**");
	for (const width of [1, 2, 5, 14, 40]) {
		const lines = renderTerminalContent([body], width, { color: true });
		expect(lines.every((line) => line.isWellFormed() && terminalWidth(line) <= width)).toBe(true);
	}
	expect(renderTerminalContent([body], 40).join("\n")).toContain("Count");
});

it("prints image descriptions by default and emits only validated image protocols in a capable terminal", async () => {
	const image = terminalImage({ data: png, alt: "One pixel\x1b[2J", columns: 8, rows: 2 });
	expect(renderTerminalContent([image], 40).join("\n")).toContain("[Image: One pixel]");
	expect(() => terminalImage({ data: new Uint8Array([1, 2]), alt: "invalid" })).toThrow();
	for (const protocol of ["kitty", "iterm2"] as const) {
		const io = terminal();
		io.output.rows = 4;
		const done = launchTerminal(
			{
				read: async () => ({ title: "Image", lines: [], content: [image], status: "Ready" }),
				submit: async () => {},
			},
			{ ...io, capabilities: { images: protocol } },
		);
		try {
			await tick();
			expect(io.frames()).toContain("[Image: One pixel]");
			expect(io.frames()).not.toContain(image.data);
			io.output.rows = 9;
			io.output.emit("resize");
			await tick();
			expect(io.frames()).toContain(protocol === "kitty" ? "\x1b_Ga=T" : "\x1b]1337;File=");
			expect(io.frames()).toContain(Buffer.from(png).toString("base64"));
		} finally {
			io.input.write("\x03");
			await done;
		}
		if (protocol === "kitty") expect(io.frames()).toContain("\x1b_Ga=d,d=i");
	}
});

it("rejects malformed extension content and prints valid image descriptions in plain mode", async () => {
	const picture = terminalImage({ data: png, alt: "Plan", columns: 4, rows: 1 });
	async function print(content: unknown) {
		const io = terminal();
		await launchTerminalExtension(
			{
				Sandbox: CodemodeSandbox,
				source: 'return {title:"Report",status:"Ready",lines:[],content:load("view")}',
				read: async () => content,
				async submit() {},
			},
			{ ...io, mode: "plain" },
		);
		return io.frames();
	}
	for (const invalid of [null, [null], [{ kind: "audio" }]])
		await expect(print(invalid)).rejects.toThrow("Invalid terminal content");
	await expect(print([{ ...picture, rows: "3" }])).rejects.toThrow("Invalid terminal image size");
	await expect(print([{ ...picture, data: "bad!" }])).rejects.toThrow("base64 PNG");
	await expect(print([{ ...picture, data: "/x==" }])).rejects.toThrow("base64 PNG");
	await expect(print([{ ...picture, pngFallback: 4 }])).rejects.toThrow("Invalid PNG rendition");
	await expect(print([{ ...picture, pngFallback: picture.data }])).rejects.toThrow("PNG rendition");
	const text = await print(["Views", picture, terminalMarkdown("---\n1) ~~old~~ and *new*")]);
	expect(text).toContain("Views\n[Image: Plan]\n────────\n1. old and new");
	expect(text).not.toContain(picture.data);
});

it("bounds image dimensions, descriptions, Markdown size and rendering width", () => {
	const wide = png.slice();
	new DataView(wide.buffer).setUint32(16, 8193);
	expect(() => terminalImage({ data: wide, alt: "Oversize" })).toThrow("dimensions");
	expect(() => terminalImage({ data: png, alt: "Tall", rows: 257 })).toThrow("size");
	expect(() => terminalImage({ data: png, alt: "x".repeat(4097) })).toThrow("description");
	expect(() => terminalMarkdown("x".repeat(262145))).toThrow("too large");
	expect(renderTerminalContent(["hidden"], 0)).toEqual([]);
});

it("prints one screen without terminal control codes or raw input for a screen reader", async () => {
	const output = new PassThrough();
	let printed = "";
	output.on("data", (chunk) => {
		printed += chunk.toString();
	});
	const close = vi.fn();
	await launchTerminal(
		{
			read: async (_signal, size) => {
				expect(size).toEqual({ columns: 80, rows: 24 });
				return {
					title: "Build",
					lines: [],
					content: [terminalMarkdown("**Ready**"), terminalImage({ data: png, alt: "Preview" })],
					status: "Complete",
				};
			},
			submit: async () => {},
			close,
		},
		{ mode: "plain", output },
	);
	expect(printed).toContain("Ready");
	expect(printed).toContain("[Image: Preview]");
	expect(printed).not.toContain("\x1b");
	expect(close).toHaveBeenCalledOnce();
});

it("keeps overlay focus and mouse hits inside the visible dialog, then restores the underlying draft", async () => {
	const io = terminal();
	io.output.columns = 60;
	io.output.rows = 15;
	let overlay = false;
	let invalidate = () => {};
	const selected: string[] = [],
		sent: string[] = [];
	const base: TerminalScreen = {
		title: "Board",
		lines: Array.from({ length: 15 }, (_, i) => `History ${i}`),
		status: "Ready",
	};
	const latest = () => io.frames().split("\x1b[2J").at(-1);
	const read = async (): Promise<TerminalScreen> =>
		overlay
			? {
					...base,
					overlay: {
						id: "choose",
						width: 30,
						height: 8,
						screen: {
							title: "Choose",
							lines: ["Review choice"],
							status: "Esc cancels",
							picker: {
								items: [
									{ id: "keep", label: "Keep" },
									{ id: "save", label: "Save" },
								],
								empty: "No match",
								choose: async (id) => {
									if (id) selected.push(id);
									overlay = false;
								},
							},
						},
					},
				}
			: base;
	const done = launchTerminal(
		{
			read,
			subscribe: (cb) => {
				invalidate = cb;
				return () => {};
			},
			submit: async (text) => {
				sent.push(text);
			},
		},
		{ ...io, mouse: true },
	);
	try {
		await tick();
		expect(latest()).not.toContain("History 0");
		io.input.write("\x1b[<64;2;2M");
		expect(latest()).toContain("History 0");
		io.input.write("\x1b[<65;2;2M");
		expect(latest()).not.toContain("History 0");
		io.input.write("draft\x1b[200~private");
		overlay = true;
		invalidate();
		await tick();
		expect(io.frames()).toContain("Choose");
		io.input.write(" data\x1b[201~");
		expect(latest()).not.toContain("private");
		io.input.write("\x1b[<65;19;7M");
		expect(latest()).toContain("› Save");
		io.input.write("\x1b[<64;19;7M");
		expect(latest()).toContain("› Keep");
		io.input.write("\x1b[<0;1;1M\x1b[<0;1;1m");
		await tick();
		expect(selected).toEqual([]);
		io.input.write("\x1b[<0;19;7M\x1b[<0;19;7m");
		await tick();
		expect(selected).toEqual(["save"]);
		io.input.write("\r");
		await tick();
		expect(sent).toEqual(["draft"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
	expect(io.frames()).toContain("\x1b[?1006h");
	expect(io.frames()).toContain("\x1b[?1006l");
});

it("validates SGR mouse reports and keeps fragmented reports out of text input", async () => {
	expect(parseTerminalMouse("\x1b[<64;9;4M")).toMatchObject({ kind: "wheel", direction: "up", column: 8, row: 3 });
	expect(parseTerminalMouse("A")).toBeUndefined();
	expect(parseTerminalMouse("\x1b[<2;3;")).toBeUndefined();
	expect(parseTerminalMouse("\x1b[<66;1;1M")).toBeUndefined();
	expect(parseTerminalMouse("\x1b[<35;1;1M")).toMatchObject({ kind: "move", button: "none" });
	expect(parseTerminalMouse("\x1b[<6;1;1m")).toMatchObject({ kind: "release", button: "right", shift: true });
	expect(parseTerminalMouse("\x1b[<0;0;4M")).toBeUndefined();
	expect(parseTerminalMouse("\x1b[<999;9;4M")).toBeUndefined();
	const io = terminal();
	const sent: string[] = [];
	const done = launchTerminal(
		{
			read: async () => ({ title: "View", lines: ["one"], status: "Ready" }),
			submit: async (value) => {
				sent.push(value);
			},
		},
		{ ...io, mouse: true },
	);
	try {
		await tick();
		io.input.write("text\x1b[<0;");
		io.input.write("8;3M\x1b[<0;8;3m\r");
		await tick();
		io.input.write("a\x1b[<0;");
		await new Promise((resolve) => setTimeout(resolve, 50));
		io.input.write("b\r");
		await tick();
		expect(sent).toEqual(["text", "ab"]);
	} finally {
		io.input.end("\x1b[<64;2");
		await done;
	}
	expect(io.input.isRaw).toBe(false);
});

it("keeps a read-only dialog from submitting to the base app and sends a new draft to the next dialog", async () => {
	const io = terminal();
	const submit = vi.fn(async () => {});
	let dialog = "Preview";
	const accepted: string[] = [];
	const done = launchTerminal(
		{
			async read() {
				const base = { title: "Dashboard", lines: [], status: "Ready" };
				if (!dialog) return base;
				return {
					...base,
					overlay: {
						id: dialog,
						screen: { ...base, title: dialog },
						async dismiss() {
							dialog = "Edit";
						},
						...(dialog === "Edit" && {
							async submit(line: string) {
								accepted.push(line);
								dialog = "";
							},
						}),
					},
				};
			},
			submit,
		},
		io,
	);
	try {
		await tick();
		io.input.write("old\r");
		await tick();
		io.input.write("\x1b");
		await vi.waitFor(() => expect(io.frames()).toContain("Edit"), { timeout: 2_000 });
		io.input.write("fresh\r");
		await tick();
		expect(accepted).toEqual(["fresh"]);
		expect(submit).not.toHaveBeenCalled();
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("restores the terminal when the output stream reports an invalid size during redraw", async () => {
	const io = terminal();
	const close = vi.fn();
	const done = launchTerminal(
		{ read: async () => ({ title: "Board", lines: [], status: "Ready" }), async submit() {}, close },
		io,
	);
	await tick();
	io.output.columns = -1;
	io.output.emit("resize");
	await expect(done).rejects.toThrow("Invalid terminal dimension");
	expect(io.input.isRaw).toBe(false);
	expect(close).toHaveBeenCalledOnce();
});
it("preserves large tables without repeating the header on every cell", () => {
	const header = "x".repeat(1024);
	const result = renderTerminalContent(
		[terminalMarkdown([`${header} | second`, "---|---", ...Array.from({ length: 1024 }, () => "b|c")].join("\n"))],
		2,
	);
	expect(result.filter((part) => part === "xx")).toHaveLength(512);
	expect(result.at(-1)).toBe("c");
});

it("keeps code identifiers and program names intact while rendering emphasis and headings", () => {
	const document = terminalMarkdown(
		"# C#\n# Languages ###\nmy_file_name and _notes_ and a__b__c\n\n```txt\n```more\n```",
	);
	expect(renderTerminalContent([document], 64)).toEqual([
		"C#",
		"Languages",
		"my_file_name and notes and a__b__c",
		"",
		"  ```more",
	]);
});

it("suppresses a plain snapshot if the session closes between reading and drawing", async () => {
	const io = terminal();
	const stop = new AbortController();
	const frame = Promise.withResolvers<TerminalScreen>();
	const end = launchTerminal(
		{ read: () => frame.promise, async submit() {} },
		{ ...io, mode: "plain", signal: stop.signal },
	);
	frame.resolve({ title: "Old", status: "Ready", lines: ["Private draft"] });
	queueMicrotask(() => stop.abort());
	await end;
	expect(io.frames()).toBe("");
});
