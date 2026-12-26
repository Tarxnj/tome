import { readStableFile, watchFiles } from "@tome/spine/files";
import { inlineImageFormats } from "@tome/shared";
import { isUtf8 } from "node:buffer";

import { basename, dirname, extname, resolve } from "node:path";
import { HttpError } from "@tome/spine/http";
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
	...inlineImageFormats,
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
export async function resolvePreviewEntry(db: TomeDb, root: string, name: string) {
	if (!/\.html?$/i.test(name) && basename(name) !== "package.json") throw invalidPreviewEntry();
	const path = localPath(db, root, name);
	const data = await readStableFile(path, 12).catch(() => {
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

export function servePreviewAssets(
	cdp: Pick<ChromiumDevTools, "send">,
	db: TomeDb,
	root: string,
	report: (message: string) => void,
) {
	const files = watchFiles(root, {
		onChange: () =>
			cdp
				.send("Page.reload", { ignoreCache: true })
				.catch(() => report("Preview could not reload. Save again or reload the page.")),
		onError: () => report("Preview could not watch every file. Reload the page to try again."),
	});
	return {
		async load(url: URL, newPage = false) {
			if (newPage) files.clear();
			const { signal } = files;
			signal.throwIfAborted();
			const name = decodeURIComponent(url.pathname.slice(1));
			const type = formats[extname(name).toLowerCase()];
			if (!type || basename(name) === "package.json") throw invalidPreviewEntry();
			const path = localPath(db, root, name);
			files.track(path);
			const body = await readStableFile(path, 12);
			signal.throwIfAborted();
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
		close: files.close,
	};
}
