import { crc32 } from "node:zlib";
import { setImmediate as tick } from "node:timers/promises";
import { expect, it } from "vitest";
import { launchTerminal, renderTerminalContent, terminalImage } from "@tome/kit/terminal";
import { terminal } from "./fixtures/terminal.ts";

const jpeg = Buffer.from(
	"/9j/4AAQSkZJRgABAgAAAQABAAD/wAARCAABAAEDAREAAhEBAxEB/9sAQwADAgIDAgIDAwMDBAMDBAUIBQUEBAUKBwcGCAwKDAwLCgsLDQ4SEA0OEQ4LCxAWEBETFBUVFQwPFxgWFBgSFBUU/9sAQwEDBAQFBAUJBQUJFA0LDRQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzSv1g/Cj/2Q==",
	"base64",
);
const png = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/ACh4oP8ETAJAgdCWaQAAAABJRU5ErkJggg==",
	"base64",
);
const gif = Buffer.from("R0lGODlhAQABAIAAACh4oAAAACwAAAAAAQABAAACAkQBADs=", "base64");
const webp = Buffer.from("UklGRhwAAABXRUJQVlA4TBAAAAAvAAAAEM1VICICxStsUSIB", "base64");

it.each([
	["JPEG", jpeg],
	["GIF", gif],
	["WebP", webp],
] as const)("sends %s to iTerm2, a prepared PNG to Kitty, and sanitized text elsewhere", async (_, data) => {
	const picture = terminalImage({ data, alt: "Cloud\x1b[2J", pngFallback: png, columns: 6 });
	expect(renderTerminalContent([picture], 30)).toEqual(["[Image: Cloud]"]);
	for (const images of ["kitty", "iterm2"] as const) {
		const io = terminal();
		const done = launchTerminal(
			{
				read: async () => ({ title: "Forecast", lines: [], content: [picture], status: "Ready" }),
				async submit() {},
			},
			{ ...io, capabilities: { images } },
		);
		try {
			await tick();
			const isKitty = images === "kitty";
			expect(io.frames()).toContain((isKitty ? png : data).toString("base64"));
			expect(io.frames()).not.toContain((isKitty ? data : png).toString("base64"));
			expect(io.frames()).toContain(isKitty ? "c=6,r=3," : "width=6;height=3;");
		} finally {
			io.input.write("\x03");
			await done;
		}
	}
});

it("keeps JPEG bytes out of Kitty frames when no PNG version is supplied", async () => {
	const picture = terminalImage({ data: jpeg, alt: "Cloud" });
	const io = terminal();
	const done = launchTerminal(
		{
			async read() {
				return { title: "Forecast", lines: [], content: [picture], status: "Ready" };
			},
			async submit() {},
		},
		{ ...io, capabilities: { images: "kitty" } },
	);
	try {
		await tick();
		expect(io.frames()).toContain("[Image: Cloud]");
		expect(io.frames()).not.toContain(jpeg.toString("base64"));
		expect(io.frames()).not.toContain("\x1b_G");
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("rejects truncated JPEGs, malformed frames and invalid or oversized alternatives", () => {
	const wide = Buffer.from(jpeg);
	wide.writeUInt16BE(8193, wide.indexOf(Buffer.from([255, 192])) + 7);
	expect(() => terminalImage({ data: wide, alt: "Too wide" })).toThrow("dimensions");
	const corrupt = Buffer.from(jpeg);
	corrupt.writeUInt16BE(1, 4);
	for (const data of [jpeg.subarray(0, -2), corrupt, Buffer.from([255, 216, 255, 217])])
		expect(() => terminalImage({ data, alt: "Broken" })).toThrow("JPEG");
	expect(() => terminalImage({ data: jpeg, alt: "Mixed", pngFallback: jpeg })).toThrow("PNG");
	expect(() => terminalImage({ data: jpeg, alt: "Large", pngFallback: Buffer.alloc(1024 * 1024) })).toThrow("large");
});

it("rejects clipped, multi-frame or oversized GIF and WebP content", () => {
	const oversizedFrame = Buffer.from(gif);
	oversizedFrame.writeUInt16LE(2, 24);
	const twoFrames = Buffer.concat([gif.subarray(0, -1), gif.subarray(19)]);
	const unknownBlock = Buffer.from(gif);
	unknownBlock[19] = 0x10;
	const missingData = Buffer.from(gif);
	missingData[30] = 0;
	const oversizedWebp = Buffer.from(webp);
	oversizedWebp.writeUInt32LE(8192, 21);
	const animation = Buffer.concat([webp.subarray(0, 12), Buffer.from("ANIM\0\0\0\0"), webp.subarray(12)]);
	animation.writeUInt32LE(animation.length - 8, 4);
	for (const data of [
		gif.subarray(0, -1),
		twoFrames,
		unknownBlock,
		missingData,
		oversizedFrame,
		webp.subarray(0, -1),
		oversizedWebp,
		animation,
	]) {
		expect(() => terminalImage({ data, alt: "Broken" })).toThrow(/image/);
	}
});

it("checks static GIF extension blocks and the canvas of a lossy WebP", () => {
	const transparent = Buffer.concat([
		gif.subarray(0, 19),
		Buffer.from([0x21, 0xf9, 4, 1, 0, 0, 0, 0]),
		gif.subarray(19),
	]);
	const frame = Buffer.from("VlA4ICwAAACwAQCdASoBAAEAAgA0JaACdLoABGaAAP7scN/uDM+rscP/kGPYL43bsAAAAA==", "base64");
	const extended = Buffer.concat([
		webp.subarray(0, 12),
		Buffer.from("VP8X"),
		Buffer.from([10, 0, 0, 0]),
		Buffer.alloc(10),
		frame,
	]);
	extended.writeUInt32LE(extended.length - 8, 4);
	for (const data of [transparent, extended]) {
		const image = terminalImage({ data, alt: "Cloud" });
		expect(renderTerminalContent([image], 20)).toEqual(["[Image: Cloud]"]);
	}
	extended[24] = 1;
	expect(() => terminalImage({ data: extended, alt: "Inconsistent canvas" })).toThrow("WebP");
});

it("requires a complete, static PNG for the original image and the fallback", () => {
	const animated = Buffer.from(png);
	animated.write("acTL", 37);
	for (const data of [png.subarray(0, -4), animated]) {
		expect(() => terminalImage({ data, alt: "Broken" })).toThrow("PNG");
		expect(() => terminalImage({ data: jpeg, alt: "Broken", pngFallback: data })).toThrow("PNG");
	}
});

it("sends one full PNG in bounded Kitty chunks", async () => {
	const comment = Buffer.from(`tEXtDescription\0${"A".repeat(6000)}`);
	const chunk = Buffer.alloc(comment.length + 8);
	chunk.writeUInt32BE(comment.length - 4);
	comment.copy(chunk, 4);
	chunk.writeUInt32BE(crc32(comment), comment.length + 4);
	const data = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
	expect(() => terminalImage({ data, pngFallback: png, alt: "Annotated chart" })).toThrow("non-PNG");
	const picture = terminalImage({ data, alt: "Annotated chart", rows: 2 });
	const io = terminal();
	const done = launchTerminal(
		{ read: async () => ({ title: "Stats", lines: [], content: [picture], status: "Ready" }), async submit() {} },
		{ ...io, capabilities: { images: "kitty" } },
	);
	try {
		await tick();
		const encoded = data.toString("base64");
		expect(io.frames()).toContain(
			`c=${io.output.columns - 1},r=2,m=1;${encoded.slice(0, 4096)}\x1b\\\x1b_Gm=0;${encoded.slice(4096)}\x1b\\`,
		);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("accepts JPEG padding and standalone markers but rejects incomplete frame and scan headers", () => {
	const withPrefix = (...values: number[]) =>
		Buffer.concat([jpeg.subarray(0, 2), Buffer.from(values), jpeg.subarray(2)]);
	const withComponents = (marker: number, offset: number) => {
		const bytes = Buffer.from(jpeg);
		bytes[bytes.indexOf(Buffer.from([255, marker])) + offset] = 0;
		return bytes;
	};
	expect(terminalImage({ data: withPrefix(255, 255, 1), alt: "One" }).data).toBeTruthy();
	for (const data of [
		withPrefix(0),
		withPrefix(255, 0),
		Buffer.from([255, 216, 255, 255, 217]),
		withComponents(0xc0, 9),
		withComponents(0xda, 4),
	])
		expect(() => terminalImage({ data, alt: "Incomplete" })).toThrow("JPEG");
});

it("checks image and fallback lengths together for content received as JSON", () => {
	const data = jpeg.toString("base64");
	const pngFallback = Buffer.alloc(1024 * 1024).toString("base64");
	expect(() => renderTerminalContent([{ kind: "image", data, pngFallback, alt: "Forecast" }], 40)).toThrow(
		"too large",
	);
});

it("requires each static frame to fit its container and finish before the trailer", () => {
	const webpWith = (...parts: Buffer[]) => {
		const data = Buffer.concat([webp.subarray(0, 12), ...parts]);
		data.writeUInt32LE(data.length - 8, 4);
		return data;
	};
	const frame = webp.subarray(12);
	for (const data of [
		Buffer.concat([png, Buffer.alloc(1)]),
		Buffer.concat([gif, Buffer.alloc(1)]),
		webpWith(frame, Buffer.alloc(3)),
		webpWith(frame, frame),
		webpWith(frame, Buffer.from("VP8X"), Buffer.alloc(4)),
		webpWith(frame, Buffer.from("VP8 "), Buffer.alloc(4)),
		webpWith(Buffer.from("EXIF"), Buffer.from([6, 0, 0, 0]), Buffer.alloc(6)),
	])
		expect(() => terminalImage({ data, alt: "Broken" })).toThrow("image");
});
