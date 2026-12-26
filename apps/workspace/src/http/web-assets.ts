import { randomBytes } from "node:crypto";
import { assetEncoding, type AssetEncoding } from "@tome/spine/compression";
import { inlineImageFormats } from "@tome/shared";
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
	...inlineImageFormats,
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
		if (!(error instanceof Error && "code" in error)) throw error;
		// Windows can also report ENOENT when the parent is a regular file.
		if (error.code === "ENOENT") {
			if (!statSync(dataDir).isDirectory()) throw error;
		} else if (error.code !== "ELOOP") throw error;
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
	if (!file || !lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
		res.writeHead(404);
		res.end("Build the web app to use sharing.");
		return;
	}
	const nonce = randomBytes(20).toString("base64");
	const page = readFileSync(file, "utf8").replace("</head>", `<meta name="tome-style" nonce="${nonce}"></head>`);
	res.writeHead(200, {
		"content-type": "text/html; charset=utf-8",
		"cache-control": "no-store",
		"referrer-policy": "no-referrer",
		"x-content-type-options": "nosniff",
		"content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
	});
	res.end(page);
}

const suffix: Record<AssetEncoding, string> = { br: ".br", gzip: ".gz" };

export function serveWebApp(res: ServerResponse, url: URL, webDistDir: string | null, requestAuth?: RequestAuth): void {
	let decodedPath: string;
	try {
		decodedPath = decodeURIComponent(url.pathname);
	} catch {
		res.writeHead(400, { "content-type": "text/plain" });
		res.end("Malformed URL");
		return;
	}
	const isAsset = decodedPath.startsWith("/assets/");
	if (!webDistDir || !existsSync(webDistDir)) {
		if (isAsset) {
			missingAsset(res);
			return;
		}
		res.writeHead(200, {
			"content-type": "text/html; charset=utf-8",
			...(requestAuth ? { "set-cookie": requestAuth.cookieHeader() } : {}),
		});
		res.end(`<!doctype html><html><body><h1>tome Server</h1><p>Build web to serve the UI.</p></body></html>`);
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

		const canCompress = isAsset && (ext === ".js" || ext === ".css" || ext === ".json");
		const encoding = canCompress
			? assetEncoding(
					res.req.headers["accept-encoding"],
					(code) => lstatSync(canonicalCandidate + suffix[code], { throwIfNoEntry: false })?.isFile() === true,
				)
			: "identity";
		if (!encoding) {
			res.writeHead(406, { vary: "Accept-Encoding", "cache-control": "no-store" }).end();
			return;
		}
		const content = readFileSync(
			encoding === "identity" ? canonicalCandidate : canonicalCandidate + suffix[encoding],
		);
		res.writeHead(200, {
			"content-type": STATIC_MIME[ext] ?? "application/octet-stream",
			"content-length": String(content.length),
			"x-content-type-options": "nosniff",
			...(canCompress ? { vary: "Accept-Encoding" } : {}),
			...(encoding !== "identity" && { "content-encoding": encoding }),
			"cache-control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
		});
		res.end(content);
		return;
	}

	if (isAsset) {
		missingAsset(res);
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

function missingAsset(res: ServerResponse) {
	res.writeHead(404, { "content-type": "text/plain", "cache-control": "no-store" });
	res.end("Asset not found");
}
