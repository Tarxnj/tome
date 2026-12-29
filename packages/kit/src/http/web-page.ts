import { lstatSync, readFileSync, existsSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { copyJson } from "../json.ts";
import { assetEncoding, type AssetEncoding } from "./compression.ts";

export const webMimeTypes: Readonly<Record<string, string>> = Object.freeze({
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".json": "application/json; charset=utf-8",
	".webmanifest": "application/manifest+json",
	".ico": "image/x-icon",
	".wasm": "application/wasm",
});
const suffix: Record<AssetEncoding, string> = { br: ".br", gzip: ".gz" };

export interface WebPage {
	/** A trusted build directory containing only public assets. Files under assets/ need content-based names. */
	directory: string | null;
	entry?: string;
	/** Trusted host markup only. Pass application data via startup. */
	head?: string;
	/** Public JSON for the authenticated page, available through readPageData. */
	startup?: unknown;
	cookie?: string;
	policy?: string;
	mediaTypes?: Readonly<Record<string, string>>;
	/** HTML for a host running without a web build. */
	fallback?: string;
}

function fail(res: ServerResponse, status: number, message: string) {
	res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
	res.end(message);
}

function publicFile(root: string, parts: readonly string[]) {
	let path = root;
	let directory = true;
	for (const part of parts) {
		if (!directory) return;
		path = join(path, part);
		const entry = lstatSync(path, { throwIfNoEntry: false });
		if (!entry || (!entry.isDirectory() && !entry.isFile())) return;
		directory = entry.isDirectory();
	}
	return directory ? undefined : path;
}

function sendAsset(res: ServerResponse, path: string, ext: string, mime: string, cache: boolean) {
	const compress = cache && (ext === ".js" || ext === ".css" || ext === ".json" || ext === ".mjs");
	const encoding = compress
		? assetEncoding(
				res.req.headers["accept-encoding"],
				(code) => lstatSync(path + suffix[code], { throwIfNoEntry: false })?.isFile() === true,
			)
		: "identity";
	if (!encoding) {
		res.writeHead(406, { vary: "Accept-Encoding", "cache-control": "no-store" }).end();
		return;
	}
	const content = readFileSync(encoding === "identity" ? path : path + suffix[encoding]);
	res.writeHead(200, {
		"content-type": mime,
		"content-length": String(content.length),
		"x-content-type-options": "nosniff",
		...(compress ? { vary: "Accept-Encoding" } : {}),
		...(encoding !== "identity" && { "content-encoding": encoding }),
		"cache-control": cache ? "public, max-age=31536000, immutable" : "no-cache",
	});
	res.end(content);
}

/** Serve one application entry or an asset after the host has authorized the request. Omit url for entry-only requests. */
export function serveWebPage(res: ServerResponse, options: WebPage, url?: URL) {
	const { directory, entry = "index.html", head = "", startup, cookie, fallback } = options;
	if (!/^[\w-][\w.-]*\.html$/.test(entry)) throw new TypeError("Invalid page name.");
	let path: string;
	try {
		path = decodeURIComponent(url?.pathname ?? "/");
	} catch {
		return fail(res, 400, "Malformed URL");
	}
	const parts = path.split("/").filter(Boolean);
	if (!path.startsWith("/") || /[\\:\0]/.test(path) || parts.some((part) => part === ".." || part === "."))
		return fail(res, 400, "Malformed URL");
	const cache = parts[0] === "assets";
	const built = directory && existsSync(directory);
	if (directory && built && parts.length) {
		const ext = extname(path).toLowerCase();
		const mime = options.mediaTypes?.[ext] ?? webMimeTypes[ext];
		if (mime && ext !== ".html" && !parts.some((part) => part.startsWith("."))) {
			const file = publicFile(directory, parts);
			if (file) return sendAsset(res, file, ext, mime, cache);
		}
	}
	if (cache) return fail(res, 404, "Asset not found");
	let html = fallback;
	if (directory && built) {
		const index = join(directory, entry);
		const info = lstatSync(index, { throwIfNoEntry: false });
		if (!info || info.isSymbolicLink()) return fail(res, 404, "Page not found");
		if (!info.isFile()) return fail(res, 500, "Invalid page");
		html = readFileSync(index, "utf8");
	}
	if (html === undefined) return fail(res, 404, "Page not found");
	const data =
		startup === undefined
			? ""
			: `<script type="application/json" id="app-data">${JSON.stringify(copyJson(startup)).replaceAll("<", "\\u003c")}</script>`;
	const page = html.replace(/<\/head>/i, () => `${head + data}</head>`);
	res.writeHead(200, {
		"content-type": "text/html; charset=utf-8",
		...(cookie && { "set-cookie": cookie }),
		"cache-control": "no-store",
		"referrer-policy": "no-referrer",
		"x-content-type-options": "nosniff",
		"x-frame-options": "DENY",
		"content-security-policy": options.policy ?? "frame-ancestors 'none'",
	});
	res.end(page);
}
