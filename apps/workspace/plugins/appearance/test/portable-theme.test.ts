import { AppearanceProposalSchema, readSchema, ThemeFileSchema } from "@tome/shared";
import { expect, it } from "vitest";
import { readableAccent, themeChanges } from "../web/theme-colors.js";

const colors = { name: "Tide", light: "#125581", dark: "#accdff" };
it("accepts accent colors and complete portable themes", () => {
	expect(readSchema(ThemeFileSchema, colors)).toEqual(colors);
	const file = {
		...colors,
		theme: "dark",
		motion: "Drift",
		font: "Serif",
		bubbles: "Both",
		wallpaper: "Gradient",
		chatVisibility: 60,
		chatBlur: 0,
		sound: "Chime",
	};
	expect(readSchema(ThemeFileSchema, file)).toEqual(file);
});

it("rejects invalid themes and never accepts code, remote media or access controls as colors", () => {
	for (const extra of [
		{ light: "url(https://example.org/)" },
		{ sky: "#aaa" },
		{ sound: "file.wav" },
		{ font: "script" },
		{ motion: "Flash" },
		{ chatBlur: 17 },
		{ chatVisibility: -1 },
		{ chatVisibility: 101 },
		{ pinFirst: ["files"] },
		{ askFirst: false },
		{ wallpaper: "Photo" },
		{ css: "body {}" },
	]) {
		expect(() => readSchema(ThemeFileSchema, { ...colors, ...extra })).toThrow();
	}
	for (const proposal of [
		{ palette: { ...colors, script: "eval()" } },
		{ accent: "preset" },
		{ wallpaper: "Photo" },
	]) {
		expect(() => readSchema(AppearanceProposalSchema, proposal)).toThrow();
	}
});

it("keeps readable accents and corrects bright on bright and dark on dark", () => {
	expect(readableAccent("#125581", false)).toBe("#125581");
	expect(readableAccent("#accdff", true)).toBe("#accdff");
	expect(readableAccent("#ffffff", false)).not.toBe("#ffffff");
	expect(readableAccent("#000000", true)).not.toBe("#000000");
});

it("separates an imported palette from device choices without resetting missing fields", () => {
	expect(themeChanges(colors)).toEqual({ palette: colors });
	expect(themeChanges({ ...colors, motion: "Glow", sky: "#010202" })).toEqual({
		palette: { ...colors, sky: "#010202" },
		motion: "Glow",
	});
});

it("shares the animated dark background between imports and agent proposals", () => {
	const appearance = { wallpaper: "Nocturne", theme: "dark", motion: "Drift" };
	expect(readSchema(AppearanceProposalSchema, appearance)).toEqual(appearance);
	expect(readSchema(ThemeFileSchema, { ...colors, ...appearance })).toEqual({ ...colors, ...appearance });
});
