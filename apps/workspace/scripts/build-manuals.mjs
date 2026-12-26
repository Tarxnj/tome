import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const workspace = resolve(import.meta.dirname, "..");
const root = resolve(workspace, "../..");

function bundle(name) {
	const pages = new Map();
	function add(guide, path) {
		if (pages.has(guide)) throw new Error(`Duplicate guide ${guide}`);
		pages.set(guide, readFileSync(path, "utf8").replaceAll("\r\n", "\n"));
	}
	function guides(dir, prefix, api = false) {
		for (const file of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, file.name);
			if (api && file.isDirectory() && file.name !== "dependencies") guides(path, `${prefix}/${file.name}`, true);
			if (!file.isFile() || !file.name.endsWith(".md")) continue;
			if (file.name === "README.md") add(api && prefix !== "api" ? prefix : `${prefix}/index`, path);
			else add(`${prefix}/${file.name.slice(0, -3)}`, path);
		}
	}
	function save() {
		const entries = Array.from(pages, ([guide, text]) => ({ guide, text })).sort((a, b) =>
			a.guide.localeCompare(b.guide, "en"),
		);
		writeFileSync(join(workspace, "server/dist", name), JSON.stringify(entries));
	}
	return { add, guides, save };
}
const manuals = bundle("manuals.json");
manuals.add("app/overview", join(workspace, "README.md"));
manuals.add("tome", join(root, "README.md"));
manuals.guides(join(workspace, "docs"), "app");
manuals.guides(join(root, "docs"), "framework");
for (const dir of JSON.parse(readFileSync(join(root, "package.json"), "utf8")).workspaces) {
	if (!dir.startsWith("packages/")) continue;
	const name = dir.slice("packages/".length);
	const files = readdirSync(join(root, dir), { withFileTypes: true });
	manuals.add(`package/${name}`, join(root, dir, "README.md"));
	if (files.some((f) => f.name === "docs" && f.isDirectory()))
		manuals.guides(join(root, dir, "docs"), `package/${name}`);
}
manuals.save();

const api = bundle("manuals-api.json");
api.guides(join(root, "docs/api"), "api", true);
api.save();
