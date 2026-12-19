import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { scheme, TOKENS } from "../src/index.js";

it("ships a CSS variable for each light and dark palette color", () => {
	const css = readFileSync(new URL("../dist/palette.css", import.meta.url), "utf8");
	for (const [selector, palette] of [
		[":root", scheme.light],
		[".dark", scheme.dark],
	] as const) {
		const block = css.split(`${selector} {`)[1]?.split("}")[0];
		for (const key of TOKENS) expect(block).toContain(`--${key}: ${palette[key]};`);
	}
});
