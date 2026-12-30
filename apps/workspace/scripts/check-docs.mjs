import { readFileSync, readdirSync } from "node:fs";
import { levelTwoSection, mapLinks, markdownFiles, verifyMarkdown } from "../../../scripts/markdown.mjs";

const guide = "docs/source-layout.md";
const featureIndex = levelTwoSection(readFileSync(guide, "utf8"), "Feature index");
const indexed = new Set();
mapLinks(featureIndex, (link, _label, href) => {
	const name = /^\.\.\/plugins\/([^/]+)$/.exec(href)?.[1];
	if (name) indexed.add(name);
	return link;
});
const broken = [];
for (const entry of readdirSync("plugins", { withFileTypes: true })) {
	if (entry.isDirectory() && !indexed.has(entry.name)) broken.push(`${guide} is missing a link to ${entry.name}`);
}
if (broken.length) throw new Error(broken.join("\n"));
const result = verifyMarkdown(["README.md", ...markdownFiles("docs")]);
console.log(`Verified ${result.markdownLinks} local links in ${result.markdownFiles} Markdown files.`);
