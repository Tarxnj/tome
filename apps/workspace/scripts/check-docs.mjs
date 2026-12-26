import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const docs = [
	"README.md",
	...readdirSync("docs")
		.filter((file) => file.endsWith(".md"))
		.map((file) => `docs/${file}`),
];
const headings = new Map();
const links = [];
for (const file of docs) {
	const markdown = readFileSync(file, "utf8").replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, "");
	const ids = new Set();
	for (const [, title] of markdown.matchAll(/^#{1,6}\s+(.+)$/gm)) {
		const id = title
			.trim()
			.toLowerCase()
			.replace(/[^\p{Letter}\p{Number}\s_-]/gu, "")
			.replace(/ /g, "-");
		let unique = id;
		for (let n = 1; ids.has(unique); n++) unique = `${id}-${n}`;
		ids.add(unique);
	}
	headings.set(resolve(file), ids);
	for (const [, href] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
		if (!/^[\w+-]+:/.test(href)) links.push({ file, href });
	}
}
const guide = "docs/source-layout.md";
const featureIndex = readFileSync(guide, "utf8").split("## Feature index\n")[1]?.split("\n## ")[0] ?? "";
const indexed = new Set([...featureIndex.matchAll(/\]\(\.\.\/plugins\/([^/)]+)\)/g)].map((match) => match[1]));
const broken = [];
for (const entry of readdirSync("plugins", { withFileTypes: true })) {
	if (entry.isDirectory() && !indexed.has(entry.name)) broken.push(`${guide} is missing a link to ${entry.name}`);
}
for (const { file, href } of links) {
	const [name, id] = decodeURIComponent(href).split("#");
	const path = name ? resolve(dirname(file), name) : resolve(file);
	if (!existsSync(path) || (id && headings.has(path) && !headings.get(path).has(id))) broken.push(`${file} → ${href}`);
}
if (broken.length) throw new Error(`Broken documentation links\n${broken.join("\n")}`);
console.log(`Verified ${links.length} local links in ${docs.length} Markdown files.`);
