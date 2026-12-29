import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createTranslator, inspectTranslations } from "@tome/kit/messages";
import { parseAst } from "vite";
import { languagePacks } from "../web/src/languages/catalogs.ts";

const folder = "apps/workspace/web/src/languages/";
const root = join(import.meta.dirname, "../../..");
const directory = join(root, folder);
const git = (...args) =>
	execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const [flag, ref, ...extra] = process.argv.slice(2);
if (flag && (flag !== "--base" || !ref || extra.length))
	throw new Error("Usage: npm run check:languages [-- --base <revision>]");
function previousRevision() {
	if (ref) return git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();
	try {
		return git("rev-parse", "--verify", process.env.GITHUB_ACTIONS ? "HEAD^" : "HEAD").trim();
	} catch {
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
	return previous.has(file) ? parse(file, git("show", `${revision}:${file}`)) : {};
}
function labels(tag) {
	const result = Object.create(null);
	for (const name of readdirSync(join(directory, tag)).sort()) {
		if (name === "books.ts" || !name.endsWith(".ts")) continue;
		for (const [key, text] of Object.entries(read(`${tag}/${name}`))) {
			if (Object.hasOwn(result, key)) throw new Error(`${tag}/${name} repeats ${key}`);
			result[key] = text;
		}
	}
	return result;
}
const french = labels("fr");
const english = Object.fromEntries(Object.keys(french).map((key) => [key, key]));
const offline = read("offline.ts");
const offlineBefore = prior("offline.ts");
for (const key of Object.keys(offline))
	if (key !== "en" && !Object.hasOwn(languagePacks, key)) throw new Error(`Unknown offline language ${key}`);
const books = read("books.ts");
const before = prior("books.ts");
let problems = 0;
let stale = 0;
function inspect(name, source, translation, reviewed) {
	const findings = inspectTranslations(source, translation, reviewed);
	for (const { issue, key } of findings) {
		console.error(`${name}: ${issue} · ${key}`);
		if (issue === "stale") stale++;
		else problems++;
	}
	if (!findings.length)
		createTranslator({ language: "en", messages: source, translations: { [name.split("/")[0]]: translation } });
}
for (const tag of Object.keys(languagePacks)) {
	const path = tag.toLowerCase();
	inspect(
		`${tag}/offline`,
		offline.en,
		offline[tag] ?? {},
		offlineBefore[tag] && offlineBefore.en ? { source: offlineBefore.en, translated: offlineBefore[tag] } : undefined,
	);
	inspect(tag, english, tag === "fr" ? french : labels(path));
	const ours = read(`${path}/books.ts`);
	const old = prior(`${path}/books.ts`);
	for (const [id, book] of Object.entries(books)) {
		inspect(
			`${tag}/${id}`,
			book,
			ours[id] ?? {},
			old[id] && before[id] ? { source: before[id], translated: old[id] } : undefined,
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
