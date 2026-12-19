import { isUtf8 } from "node:buffer";
import { constants, watch, type FSWatcher } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import { HttpError } from "../../../src/http/http-body.js";
import { assertWithinWorkspace } from "../../../src/security.js";
import type { TomeDb } from "../../../src/storage/database.js";
import type { ChromiumDevTools } from "../../computer/server/chromium-devtools.js";

const formats: Record<string, string> = {
	".html": "text/html",
	".htm": "text/html",
	".css": "text/css",
	".js": "text/javascript",
	".mjs": "text/javascript",
	".json": "application/json",
	".svg": "image/svg+xml",
	".png": "image/png",
	".webp": "image/webp",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".wasm": "application/wasm",
};
const invalidPreviewEntry = () => new HttpError(400, "Choose an HTML file or package.json in this workspace.");
function localPath(db: TomeDb, root: string, entry: string) {
	if (
		entry.split(/[\\/]/).some((part) => !part || part.startsWith(".") || part === "node_modules") ||
		entry.includes(":")
	)
		throw invalidPreviewEntry();
	const path = assertWithinWorkspace(root, entry, db.sensitiveInternalPaths(), db);
	if (path !== resolve(root, entry)) throw invalidPreviewEntry();
	return path;
}
async function readPreviewFile(path: string) {
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.nlink !== 1 || stat.size > 12 * 1024 * 1024 || (await realpath(path)) !== path)
			throw invalidPreviewEntry();
		const data = Buffer.alloc(stat.size);
		await file.read(data, 0, data.length, 0);
		return data;
	} finally {
		await file.close();
	}
}

export async function resolvePreviewEntry(db: TomeDb, root: string, name: string) {
	if (!/\.html?$/i.test(name) && basename(name) !== "package.json") throw invalidPreviewEntry();
	const path = localPath(db, root, name);
	const data = await readPreviewFile(path).catch(() => {
		throw invalidPreviewEntry();
	});
	if (basename(name) !== "package.json") return { root: dirname(path), page: basename(path) };
	let script: unknown;
	try {
		script = JSON.parse(data.toString()).scripts?.dev;
	} catch {
		throw invalidPreviewEntry();
	}
	if (typeof script !== "string" || !script.trim()) throw new HttpError(400, "The project needs a dev script.");
	return { root: dirname(path), script };
}

export function servePreviewAssets(cdp: ChromiumDevTools, db: TomeDb, root: string, report: (message: string) => void) {
	const dirs = new Map<string, FSWatcher>();
	const requested = new Set<string>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	function observe(path: string) {
		const folder = dirname(path);
		if (requested.size >= 1000) return;
		requested.add(path);
		if (dirs.has(folder) || dirs.size >= 100) return;
		const watcher = watch(folder, { persistent: false }, (_, name) => {
			if (name && !requested.has(resolve(folder, name))) return;
			clearTimeout(timer);
			timer = setTimeout(
				() =>
					void cdp
						.send("Page.reload", { ignoreCache: true })
						.catch(() => report("Preview could not reload. Save again or reload the page.")),
				120,
			);
		});
		watcher.on("error", () => {
			watcher.close();
			dirs.delete(folder);
			report("Preview stopped watching for edits. Reload the page to reconnect.");
		});
		dirs.set(folder, watcher);
	}
	return {
		async load(url: URL) {
			const name = decodeURIComponent(url.pathname.slice(1));
			const type = formats[extname(name).toLowerCase()];
			if (!type || basename(name) === "package.json") throw invalidPreviewEntry();
			const path = localPath(db, root, name);
			observe(path);
			const body = await readPreviewFile(path);
			const contentType = type.startsWith("text/") && isUtf8(body) ? `${type}; charset=utf-8` : type;
			return {
				responseCode: 200,
				responseHeaders: [
					{ name: "Content-Type", value: contentType },
					{ name: "Cache-Control", value: "no-store" },
					{
						name: "Content-Security-Policy",
						value: "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'",
					},
				],
				body: body.toString("base64"),
			};
		},
		close() {
			for (const watcher of dirs.values()) watcher.close();
			clearTimeout(timer);
		},
	};
}
