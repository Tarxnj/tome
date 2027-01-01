import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createTranslator, inspectTranslations, messageSignature } from "@tome/kit/messages";
import { parseAst } from "vite";
import { languagePacks } from "../web/src/languages/catalogs.ts";

const folder = "apps/workspace/web/src/languages/";
const root = join(import.meta.dirname, "../../..");
const directory = join(root, folder);
const git = (...args) =>
	execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const {
	values: { base: ref, changes: language },
} = parseArgs({ options: { base: { type: "string" }, changes: { type: "string" } } });
if (ref === "" || (language !== undefined && !Object.hasOwn(languagePacks, language))) {
	console.error(
		`Usage: npm run check:languages [-- --base <revision> --changes <${Object.keys(languagePacks).join("|")}>]`,
	);
	process.exit(1);
}
function previousRevision() {
	const base = ref ?? (process.env.GITHUB_ACTIONS ? "HEAD^" : "HEAD");
	try {
		return git("rev-parse", "--verify", "--end-of-options", `${base}^{commit}`).trim();
	} catch {
		if (ref || language) {
			console.error(
				`Cannot read translation base ${JSON.stringify(base)}. Check the revision and available Git history.`,
			);
			process.exit(1);
		}
		// Archive and shallow checkouts can still verify every current key.
		return undefined;
	}
}
const revision = previousRevision();

// Catalogs are literal data. Reading a comparison revision must never execute its code.
function parse(file, text) {
	const tree = parseAst(text.replace(/\s+as const;?\s*$/, ";"));
	const statement = tree.body.find((node) => node.type === "ExportDefaultDeclaration");
	if (!statement) throw new Error(`${file} needs a default catalog`);
	function value(node) {
		if (node.type === "Literal" && typeof node.value === "string") return node.value;
		if (node.type !== "ObjectExpression") throw new Error(`Use literal messages in ${file}`);
		const output = Object.create(null);
		for (const item of node.properties) {
			if (item.type !== "Property" || item.computed || item.shorthand || item.kind !== "init")
				throw new Error(`Expected a message in ${file}`);
			const key = item.key.type === "Identifier" ? item.key.name : item.key.value;
			if (typeof key !== "string" || !key) throw new Error(`Unnamed key in ${file}`);
			if (Object.hasOwn(output, key)) throw new Error(`${file} repeats ${key}`);
			output[key] = value(item.value);
		}
		return output;
	}
	return value(statement.declaration);
}
const read = (name) => parse(name, readFileSync(join(directory, name), "utf8"));
const previous = revision
	? new Set(git("ls-tree", "-r", "--name-only", revision, "--", folder).trim().split("\n"))
	: new Set();
function prior(name) {
	const file = folder + name;
	return previous.has(file) ? parse(file, git("show", `${revision}:${file}`)) : Object.create(null);
}
function labels(tag, fromGit = false) {
	const result = Object.create(null);
	const prefix = `${folder}${tag}/`;
	const names = fromGit
		? [...previous].filter((file) => file.startsWith(prefix)).map((file) => file.slice(prefix.length))
		: readdirSync(join(directory, tag));
	for (const name of names.sort()) {
		if (name === "books.ts" || name.includes("/") || !name.endsWith(".ts")) continue;
		const path = `${tag}/${name}`;
		for (const [key, text] of Object.entries(fromGit ? prior(path) : read(path))) {
			if (Object.hasOwn(result, key)) throw new Error(`${tag}/${name} repeats ${key}`);
			result[key] = text;
		}
	}
	return result;
}
const french = labels("fr");
const originalLabels = (book) => Object.fromEntries(Object.keys(book).map((key) => [key, key]));
const english = originalLabels(french);
const offline = read("offline.ts");
const offlineBefore = prior("offline.ts");
for (const key of Object.keys(offline))
	if (key !== "en" && !Object.hasOwn(languagePacks, key)) throw new Error(`Unknown offline language ${key}`);
const books = read("books.ts");
const before = prior("books.ts");
const printable = (text) => JSON.stringify(text).slice(1, -1);
function describe(message) {
	if (message === undefined) return "(absent)";
	const [, placeholders] = messageSignature(message).split(":");
	const parameters = placeholders ? placeholders.split(",") : [];
	if (typeof message !== "string" && !parameters.includes("{count}")) parameters.unshift("{count} (plural selector)");
	const text =
		typeof message === "string"
			? JSON.stringify(message)
			: Object.keys(message)
					.sort()
					.map((form) => `${printable(form)} ${JSON.stringify(message[form])}`)
					.join(" · ");
	return `${text} · parameters ${parameters.join(", ") || "none"}`;
}
const entry = (book, key) => describe(Object.hasOwn(book, key) ? book[key] : undefined);
function changes(tag, key, current, previous) {
	const now = entry(current, key);
	const was = previous && entry(previous, key);
	return was && was !== now ? `  - ${tag} ${was}\n  + ${tag} ${now}` : `    ${tag} ${now}`;
}
let problems = 0;
let stale = 0;
function inspect(name, source, translation, reviewed) {
	const tag = name.split("/")[0];
	const findings = inspectTranslations(source, translation, reviewed);
	if (tag === language && reviewed) {
		const keys = new Set([...Object.keys(reviewed.source), ...Object.keys(source)]);
		for (const key of keys) {
			if (
				entry(source, key) === entry(reviewed.source, key) &&
				entry(translation, key) === entry(reviewed.translated, key)
			)
				continue;
			const kind = !Object.hasOwn(source, key)
				? "removed"
				: !Object.hasOwn(reviewed.source, key)
					? "added"
					: "changed";
			console.log(
				[
					printable(`${name}: ${kind} · ${key}`),
					changes("en", key, source, reviewed.source),
					changes(tag, key, translation, reviewed.translated),
				].join("\n"),
			);
		}
	}
	if (findings.every(({ issue }) => issue === "stale")) {
		try {
			createTranslator({ language: "en", messages: source, translations: { [tag]: translation } });
		} catch (error) {
			console.error(printable(`${name}: ${error.message}`));
			problems++;
		}
	}
	for (const { issue, key } of findings) {
		console.error(
			[
				printable(`${name}: ${issue} · ${key}`),
				changes("en", key, source, reviewed?.source),
				changes(tag, key, translation, reviewed?.translated),
			].join("\n"),
		);
		if (issue === "stale") stale++;
		else problems++;
	}
}
for (const tag of Object.keys(languagePacks)) {
	const path = tag.toLowerCase();
	inspect(
		`${tag}/offline`,
		offline.en,
		offline[tag] ?? {},
		revision ? { source: offlineBefore.en ?? {}, translated: offlineBefore[tag] ?? {} } : undefined,
	);
	const oldFrench = tag === language ? labels("fr", true) : undefined;
	inspect(
		tag,
		english,
		tag === "fr" ? french : labels(path),
		oldFrench
			? { source: originalLabels(oldFrench), translated: tag === "fr" ? oldFrench : labels(path, true) }
			: undefined,
	);
	const ours = read(`${path}/books.ts`);
	const old = prior(`${path}/books.ts`);
	const namespaces = new Set([...Object.keys(books), ...(tag === language ? Object.keys(before) : [])]);
	for (const id of namespaces) {
		const book = books[id] ?? {};
		inspect(
			`${tag}/${id}`,
			book,
			ours[id] ?? {},
			revision ? { source: before[id] ?? {}, translated: old[id] ?? {} } : undefined,
		);
	}
	for (const key of Object.keys(ours))
		if (!Object.hasOwn(books, key)) throw new Error(`${tag}: obsolete namespace ${key}`);
}
const count =
	Object.keys(english).length +
	Object.keys(offline.en).length +
	Object.values(books).reduce((sum, book) => sum + Object.keys(book).length, 0);
console.log(
	`Checked ${count} messages in ${Object.keys(languagePacks).length} translations. ${problems} errors and ${stale} translations to review.`,
);
if (problems || (ref && stale)) process.exitCode = 1;
