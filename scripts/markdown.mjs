import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const ignored = new Set([".git", ".wrangler", "node_modules", "coverage", "dist", "target", "release", "work"]);

export function markdownFiles(directory) {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const file = path.join(directory, entry.name);
		if (entry.isDirectory()) return ignored.has(entry.name) ? [] : markdownFiles(file);
		return entry.name.endsWith(".md") ? [file] : [];
	});
}

// The same fence rules apply to checking headings and rewriting links in package archives.
function mapProse(markdown, visit) {
	let fence;
	return markdown
		.split("\n")
		.map((line) => {
			const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
			if (marker && !fence) {
				fence = marker;
				return line;
			}
			if (fence) {
				if (marker?.startsWith(fence) && line.trim() === marker) fence = undefined;
				return line;
			}
			return visit(line);
		})
		.join("\n");
}

const headingPattern = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

export function levelTwoSection(markdown, title) {
	const lines = [];
	let active = false;
	mapProse(markdown, (line) => {
		const heading = headingPattern.exec(line);
		if (heading && heading[1].length <= 2) active = heading[1] === "##" && heading[2] === title;
		else if (active) lines.push(line);
		return line;
	});
	return lines.join("\n");
}

export function mapLinks(markdown, visit) {
	return mapProse(markdown, (line) => line.replace(/\[([^\]]*)\]\(([^)]+)\)/g, visit));
}

export function headingSlug(title) {
	return title
		.toLowerCase()
		.replace(/<[^>]+>|[`*~]/g, "")
		.replace(/[^\p{Letter}\p{Number}\p{Mark}_\s-]/gu, "")
		.trim()
		.replace(/\s/g, "-");
}

function headings(filename) {
	const found = new Set();
	const duplicates = new Map();
	mapProse(readFileSync(filename, "utf8"), (line) => {
		const title = headingPattern.exec(line)?.[2];
		if (!title) return line;
		const slug = headingSlug(title);
		let id = slug;
		while (found.has(id)) {
			const suffix = (duplicates.get(slug) ?? 0) + 1;
			duplicates.set(slug, suffix);
			id = `${slug}-${suffix}`;
		}
		found.add(id);
		return line;
	});
	return found;
}

export function verifyMarkdown(files) {
	const cache = new Map();
	let links = 0;
	let anchors = 0;
	for (const filename of files) {
		mapLinks(readFileSync(filename, "utf8"), (link, _label, href) => {
			if (/^[a-z]+:/i.test(href)) return link;
			const [pathname, fragment] = href.split("#");
			const target = path.resolve(
				path.dirname(filename),
				pathname ? decodeURIComponent(pathname) : path.basename(filename),
			);
			if (!existsSync(target)) throw new Error(`Broken documentation link: ${filename} -> ${href}`);
			links++;
			if (fragment && target.endsWith(".md")) {
				if (!cache.has(target)) cache.set(target, headings(target));
				if (!cache.get(target).has(decodeURIComponent(fragment)))
					throw new Error(`Missing documentation heading: ${filename} -> ${href}`);
				anchors++;
			}
			return link;
		});
	}
	return { markdownFiles: files.length, markdownLinks: links, anchors };
}
