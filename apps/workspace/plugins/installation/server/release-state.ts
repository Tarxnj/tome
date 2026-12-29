import { createHash, randomUUID } from "node:crypto";
import {
	linkSync,
	lstatSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readPointer, validRelease, type InstallPaths } from "./platform.ts";

type ReleaseFile = { path: string; sha256: string; executable: boolean } | { path: string; target: string };
type Manifest = { format: 1; commit: string; files: ReleaseFile[] };
function isReleaseFile(raw: unknown): raw is ReleaseFile {
	if (!raw || typeof raw !== "object" || !("path" in raw) || typeof raw.path !== "string") return false;
	if ("target" in raw) return typeof raw.target === "string" && Object.keys(raw).length === 2;
	return (
		"sha256" in raw &&
		typeof raw.sha256 === "string" &&
		/^[0-9a-f]{64}$/.test(raw.sha256) &&
		"executable" in raw &&
		typeof raw.executable === "boolean" &&
		Object.keys(raw).length === 3
	);
}
function isManifest(raw: unknown): raw is Manifest {
	return (
		!!raw &&
		typeof raw === "object" &&
		"format" in raw &&
		raw.format === 1 &&
		"commit" in raw &&
		typeof raw.commit === "string" &&
		/^[0-9a-f]{40}$/.test(raw.commit) &&
		"files" in raw &&
		Array.isArray(raw.files) &&
		raw.files.every(isReleaseFile) &&
		Object.keys(raw).length === 3
	);
}
const manifestName = ".tome-manifest.json";
const rollbackName = ".tome-rollback.json";

function inRelease(root: string, path: string) {
	const rel = relative(root, path);
	return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function releaseInventory(root: string): Manifest["files"] {
	const files: Manifest["files"] = [];
	function walk(directory: string) {
		for (const name of readdirSync(directory).sort()) {
			if (directory === root && [".git", ".tome-previous", manifestName, rollbackName].includes(name)) continue;
			const path = join(directory, name);
			const stat = lstatSync(path);
			const rel = relative(root, path).split(sep).join("/");
			if (stat.isDirectory()) walk(path);
			else if (stat.isSymbolicLink()) {
				const target = realpathSync(path);
				if (!inRelease(root, target)) throw new Error(`A release link leaves its folder: ${rel}`);
				files.push({ path: rel, target: relative(root, target).split(sep).join("/") });
			} else if (stat.isFile()) {
				files.push({
					path: rel,
					sha256: createHash("sha256").update(readFileSync(path)).digest("hex"),
					executable: (stat.mode & 0o111) !== 0,
				});
			} else throw new Error(`Unsupported release file: ${rel}`);
		}
	}
	walk(root);
	return files;
}

export function recordRelease(release: string, commit: string) {
	const manifest: Manifest = { format: 1, commit, files: releaseInventory(release) };
	writeFileSync(join(release, manifestName), `${JSON.stringify(manifest)}\n`, { flag: "wx", mode: 0o600 });
}

export function verifyRelease(release: string) {
	if (!lstatSync(release).isDirectory() || !lstatSync(join(release, manifestName)).isFile())
		throw new Error("The saved release was replaced.");
	const raw: unknown = JSON.parse(readFileSync(join(release, manifestName), "utf8"));
	if (!isManifest(raw)) throw new Error("Invalid saved release manifest.");
	const seen = new Set<string>();
	for (const file of raw.files) {
		if (
			!file.path ||
			file.path.includes("\\") ||
			!inRelease(release, resolve(release, file.path)) ||
			seen.has(file.path)
		)
			throw new Error("Invalid path in saved release manifest.");
		seen.add(file.path);
	}
	if (JSON.stringify(raw.files) !== JSON.stringify(releaseInventory(release)))
		throw new Error("The saved release has changed. Rebuild it from a trusted checkout.");
	return raw;
}

/** Compare structure and applied migrations without archiving user data. */
function databaseSchemas(data: string) {
	const result: Record<string, unknown> = {};
	function inspect(directory: string) {
		const info = lstatSync(directory, { throwIfNoEntry: false });
		if (!info) return;
		if (!info.isDirectory()) throw new Error("A managed data directory was replaced.");
		for (const file of readdirSync(directory)
			.filter((file) => file.endsWith(".sqlite"))
			.sort()) {
			const path = join(directory, file);
			if (!lstatSync(path).isFile()) throw new Error("A managed database was replaced.");
			const db = new DatabaseSync(path, { readOnly: true });
			try {
				const schema = db
					.prepare(
						"SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name",
					)
					.all();
				const migrations = schema.some((row) => row.name === "tome_app_migrations" && row.type === "table")
					? db.prepare("SELECT id,name FROM tome_app_migrations ORDER BY id").all()
					: [];
				result[relative(data, path)] = { version: db.prepare("PRAGMA user_version").get(), schema, migrations };
			} finally {
				db.close();
			}
		}
	}
	inspect(data);
	const owners = join(data, "workspace-owners");
	const info = lstatSync(owners, { throwIfNoEntry: false });
	if (info) {
		if (!info.isDirectory()) throw new Error("The workspace owner folder was replaced.");
		for (const sub of readdirSync(owners, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
			if (sub.isSymbolicLink()) throw new Error("A workspace owner folder was replaced.");
			if (sub.isDirectory()) inspect(join(owners, sub.name, "space"));
		}
	}
	return JSON.stringify(result);
}

export function recordRollback(release: string, data: string) {
	const file = join(release, rollbackName);
	const next = `${file}.${randomUUID()}.next`;
	try {
		writeFileSync(next, databaseSchemas(data), { flag: "wx", mode: 0o600 });
		renameSync(next, file);
	} finally {
		rmSync(next, { force: true });
	}
}

export function checkRollbackData(release: string, data: string) {
	if (
		!lstatSync(join(release, rollbackName), { throwIfNoEntry: false })?.isFile() ||
		readFileSync(join(release, rollbackName), "utf8") !== databaseSchemas(data)
	)
		throw new Error(
			"The database schema changed after this update. Restore a complete pre-update backup before rolling back.",
		);
}

export function activateRelease(paths: InstallPaths, release: string, previous?: string) {
	if (!validRelease(release) || (previous !== undefined && (!validRelease(previous) || previous === release)))
		throw new Error("Invalid release name.");
	const target = join(paths.root, release);
	if (!lstatSync(target).isDirectory()) throw new Error("The managed release folder was replaced.");
	// Creating the first link is already exclusive. macOS cannot hard-link a directory symlink.
	if (paths.platform !== "win32" && !previous) {
		symlinkSync(target, paths.current);
		return;
	}
	const next = `${paths.current}.${randomUUID()}.next`;
	try {
		if (paths.platform === "win32") {
			writeFileSync(next, JSON.stringify({ format: 1, release, ...(previous && { previous }) }), {
				flag: "wx",
				mode: 0o600,
			});
		} else {
			if (previous) {
				const saved = join(target, ".tome-previous");
				const temp = `${saved}.${randomUUID()}`;
				try {
					writeFileSync(temp, previous, { flag: "wx", mode: 0o600 });
					renameSync(temp, saved);
				} finally {
					rmSync(temp, { force: true });
				}
			}
			symlinkSync(target, next);
		}
		if (previous) renameSync(next, paths.current);
		else linkSync(next, paths.current);
	} finally {
		rmSync(next, { force: true });
	}
}

export function previousRelease(paths: InstallPaths) {
	const previous = readPointer(paths).previous;
	if (!previous) throw new Error("No previous managed release is available.");
	const release = join(paths.root, previous);
	const marker = join(release, ".tome-install");
	if (
		!lstatSync(release, { throwIfNoEntry: false })?.isDirectory() ||
		!lstatSync(marker, { throwIfNoEntry: false })?.isFile() ||
		readFileSync(marker, "utf8") !== "managed"
	)
		throw new Error("The previous release was replaced.");
	return release;
}
