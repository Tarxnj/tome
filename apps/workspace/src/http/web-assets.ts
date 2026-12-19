import {
	existsSync,
	realpathSync,
	lstatSync,
	statSync,
	readFileSync,
	constants,
	openSync,
	closeSync,
	fstatSync,
} from "node:fs";
import type { ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { isPathInside, resolveCanonicalPath, type RequestAuth } from "../security.js";

export const STATIC_MIME: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".json": "application/json; charset=utf-8",
	".webmanifest": "application/manifest+json",
	".ico": "image/x-icon",
};

export function sendAppearance(res: ServerResponse, dataDir: string) {
	let css = "";
	let fd: number | undefined;
	try {
		fd = openSync(join(dataDir, "appearance.css"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		const info = fstatSync(fd);
		if (info.isFile() && info.size <= 128 * 1024) css = readFileSync(fd, "utf8");
	} catch (error) {
		if (!(error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ELOOP")))
			throw error;
	} finally {
		if (fd !== undefined) closeSync(fd);
	}
	res.writeHead(200, {
		"content-type": "text/css; charset=utf-8",
		"cache-control": "private, no-store",
		"x-content-type-options": "nosniff",
	});
	res.end(css);
}

export function serveGuest(res: ServerResponse, webDistDir: string | null) {
	const file = webDistDir && join(webDistDir, "guest.html");
	if (!file || !existsSync(file)) {
		res.writeHead(404);
		res.end("Build the web app to use sharing.");
		return;
	}
	res.writeHead(200, {
		"content-type": "text/html; charset=utf-8",
		"cache-control": "no-store",
		"referrer-policy": "no-referrer",
		"x-content-type-options": "nosniff",
		"content-security-policy":
			"default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
	});
	res.end(readFileSync(file));
}

function acceptsBrotli(item: string) {
	const match = /^br(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(item.trim());
	return match !== null && Number(match[1] ?? 1) > 0;
}

export function serveWebApp(res: ServerResponse, url: URL, webDistDir: string | null, requestAuth?: RequestAuth): void {
	if (!webDistDir || !existsSync(webDistDir)) {
		res.writeHead(200, {
			"content-type": "text/html; charset=utf-8",
			...(requestAuth ? { "set-cookie": requestAuth.cookieHeader() } : {}),
		});
		res.end(`<!doctype html><html><body><h1>tome Server</h1><p>Build web to serve the UI.</p></body></html>`);
		return;
	}
	let decodedPath: string;
	try {
		decodedPath = decodeURIComponent(url.pathname);
	} catch {
		res.writeHead(400, { "content-type": "text/plain" });
		res.end("Malformed URL");
		return;
	}
	const safeRel = normalize(decodedPath).replace(/^(\.\.(\/|\\|$))+/, "");
	const resolvedDist = realpathSync.native(resolve(webDistDir));
	const candidate = join(resolvedDist, safeRel === "/" ? "index.html" : safeRel);
	const canonicalCandidate = resolveCanonicalPath(candidate);

	if (
		isPathInside(canonicalCandidate, resolvedDist) &&
		existsSync(canonicalCandidate) &&
		statSync(canonicalCandidate).isFile() &&
		extname(canonicalCandidate) !== ".html"
	) {
		const ext = extname(canonicalCandidate).toLowerCase();
		const immutable = decodedPath.startsWith("/assets/");
		const canCompress = immutable && (ext === ".js" || ext === ".css" || ext === ".json");
		const encoded = `${canonicalCandidate}.br`;
		const useBrotli =
			canCompress &&
			res.req.headers["accept-encoding"]?.split(",").some(acceptsBrotli) &&
			lstatSync(encoded, { throwIfNoEntry: false })?.isFile();
		const content = readFileSync(useBrotli ? encoded : canonicalCandidate);
		res.writeHead(200, {
			"content-type": STATIC_MIME[ext] ?? "application/octet-stream",
			"content-length": String(content.length),
			"x-content-type-options": "nosniff",
			...(canCompress ? { vary: "Accept-Encoding" } : {}),
			...(useBrotli ? { "content-encoding": "br" } : {}),
			"cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
		});
		res.end(content);
		return;
	}

	const indexPath = join(resolvedDist, "index.html");
	if (!existsSync(indexPath)) {
		res.writeHead(404, { "content-type": "text/plain" });
		res.end("index.html not found");
		return;
	}
	const html = readFileSync(indexPath, "utf8").replace(
		"</head>",
		`${requestAuth ? `<meta name="tome-token" content="${requestAuth.token}" />` : '<meta name="tome-device" content="paired" /><link rel="manifest" href="/tome.webmanifest" /><link rel="apple-touch-icon" href="/tome-icon.png" />'}<link rel="stylesheet" href="/api/appearance.css" /></head>`,
	);
	res.writeHead(200, {
		"content-type": "text/html; charset=utf-8",
		...(requestAuth ? { "set-cookie": requestAuth.cookieHeader() } : {}),
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
		"x-frame-options": "DENY",
		"content-security-policy": "frame-ancestors 'none'",
	});
	res.end(html);
}
