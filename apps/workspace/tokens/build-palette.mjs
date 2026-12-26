import { writeFileSync } from "node:fs";
import { scheme, TOKENS } from "./dist/index.js";

function rule(selector, palette) {
	const variables = TOKENS.map((key) => `  --${key}: ${palette[key]};`);
	return [`${selector} {`, ...variables, "}", ""].join("\n");
}

writeFileSync(new URL("./dist/palette.css", import.meta.url), rule(":root", scheme.light) + rule(".dark", scheme.dark));
