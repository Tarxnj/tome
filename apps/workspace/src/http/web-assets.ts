import { randomBytes } from "node:crypto";
import { serveWebPage, webMimeTypes } from "@tome/spine/http";
import { inlineImageFormats } from "@tome/shared";
import { lstatSync, statSync, readFileSync, constants, openSync, closeSync, fstatSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import type { RequestAuth } from "../security.js";
export const STATIC_MIME: Readonly<Record<string, string>> = { ...webMimeTypes, ...inlineImageFormats };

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
	serveWebPage(res, {
		directory: webDistDir,
		entry: "guest.html",
		head: `<meta name="tome-style" nonce="${nonce}">`,
		policy: `default-src 'none'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
	});
}
export function serveWebApp(res: ServerResponse, url: URL, webDistDir: string | null, requestAuth?: RequestAuth): void {
	serveWebPage(
		res,
		{
			directory: webDistDir,
			mediaTypes: STATIC_MIME,
			...(requestAuth ? { cookie: requestAuth.cookieHeader() } : {}),
			head: `${requestAuth ? `<meta name="tome-token" content="${requestAuth.token}" />` : '<meta name="tome-device" content="paired" /><link rel="manifest" href="/tome.webmanifest" /><link rel="apple-touch-icon" href="/tome-icon.png" />'}<link rel="stylesheet" href="/api/appearance.css" />`,
			fallback: "<!doctype html><html><body><h1>tome Server</h1><p>Build web to serve the UI.</p></body></html>",
		},
		url,
	);
}
