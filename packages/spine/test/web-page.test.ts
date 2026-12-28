import { request, createServer, IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { brotliCompressSync } from "node:zlib";
import { Type } from "typebox";
import { expect, it, onTestFinished, vi } from "vitest";
import { serveWebPage, type WebPage } from "@tome/spine/http";
import { readPageData, preferredLanguage, watchColorScheme, preferredColorScheme } from "@tome/spine/web";

async function site(page?: WebPage) {
	const dir = mkdtempSync(join(tmpdir(), "page-"));
	const web = join(dir, "public");
	const label = '</script><img src="/test" onload=boom>&$&"';
	const server = createServer((req, res) =>
		page
			? serveWebPage(res, page)
			: serveWebPage(
					res,
					{
						directory: web,
						cookie: "owner=here; HttpOnly",
						head: '<link rel="stylesheet" href="/style.css">',
						startup: { label },
						fallback: "Offline",
					},
					new URL(req.url ?? "/", "http://localhost"),
				),
	);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	onTestFinished(async () => {
		await new Promise<void>((r) => server.close(() => r()));
		rmSync(dir, { recursive: true, force: true });
	});
	const address = server.address();
	if (!address || typeof address === "string") throw Error("Missing port");
	const origin = `http://127.0.0.1:${address.port}`;
	return {
		dir,
		web,
		label,
		origin,
		get: (suffix: string, headers?: HeadersInit) => fetch(origin + suffix, headers ? { headers } : {}),
	};
}
it("escapes typed startup values on navigation and keeps them off static responses", async () => {
	const { get, web, label } = await site();
	expect(await (await get("/")).text()).toContain("Offline");
	expect((await get("/assets/missing.js")).status).toBe(404);
	mkdirSync(web);
	expect((await get("/welcome")).status).toBe(404);
	writeFileSync(join(web, "index.html"), "<head></head><body></body>");
	const page = await get("/welcome");
	expect(page.headers.get("cache-control")).toContain("no-store");
	expect(page.headers.get("set-cookie")).toContain("owner");
	const html = await page.text();
	expect(html).not.toContain("<img");
	expect(html).toContain("/style.css");
	const text = html.match(/<script[^>]*>(.*?)<\/script>/)?.[1];
	if (!text) throw Error("Missing startup data");
	const schema = Type.Object({ label: Type.String() });
	expect(readPageData(schema, { textContent: text })).toEqual({ label });
	expect(() => readPageData(schema, { textContent: "{}" })).toThrow();
	expect(() => readPageData(schema, null)).toThrow();
	mkdirSync(join(web, "assets"));
	const raw = "console.log('ok')";
	writeFileSync(join(web, "assets", "main.js"), raw);
	writeFileSync(join(web, "assets", "main.js.br"), brotliCompressSync(raw));
	const js = await get("/assets/main.js", { "accept-encoding": "br" });
	expect(js.headers.get("content-encoding")).toBe("br");
	expect(js.headers.has("set-cookie")).toBe(false);
	expect(await js.text()).toBe(raw);
	expect((await get("/assets/main.js", { "accept-encoding": "*;q=0" })).status).toBe(406);
});
it("never follows public file symlinks, invalid paths or an unexpected HTML entry", async () => {
	const { get, web, dir, origin } = await site();
	mkdirSync(web);
	mkdirSync(join(web, "assets"));
	writeFileSync(join(dir, "private"), "private text");
	writeFileSync(join(web, "index.html"), "own page");
	writeFileSync(join(web, "assets", "hidden.HTML"), "other page");
	if (process.platform !== "win32") {
		symlinkSync(join(dir, "private"), join(web, "assets", "sample.js"));
		expect((await get("/assets/sample.js")).status).toBe(404);
	}
	expect((await get("/assets/hidden.HTML")).status).toBe(404);
	for (const path of ["/%EA", "/assets/a%00.js", "/assets/..%2Fprivate", "/assets/%5Cprivate"]) {
		const status = await new Promise((resolve, reject) => {
			const req = request(origin + path, (res) => {
				res.resume();
				resolve(res.statusCode);
			});
			req.on("error", reject);
			req.end();
		});
		expect(status, path).toBe(400);
	}
});
it("picks a supported language by preference then region", () => {
	const supported = ["en", "fr", "pt-BR"] as const;
	expect(preferredLanguage(supported, ["fr-CA", "en"])).toBe("fr");
	expect(preferredLanguage(supported, ["pt-br"])).toBe("pt-BR");
	expect(preferredLanguage(supported, ["de"])).toBe("en");
});

it("uses device colors only when selected and stops on unmount", () => {
	const events = Object.assign(new EventTarget(), { matches: true });
	vi.stubGlobal("window", { matchMedia: () => events });
	try {
		const apply = vi.fn();
		expect(preferredColorScheme("system")).toBe("dark");
		expect(preferredColorScheme("light")).toBe("light");
		const stop = watchColorScheme("system", apply);
		events.matches = false;
		expect(preferredColorScheme("system")).toBe("light");
		events.dispatchEvent(new Event("change"));
		stop();
		events.matches = true;
		events.dispatchEvent(new Event("change"));
		expect(apply.mock.calls).toEqual([["dark"], ["light"]]);
		watchColorScheme("light", apply)();
		expect(apply).toHaveBeenCalledTimes(3);
	} finally {
		vi.unstubAllGlobals();
	}
});

it("boots from the page data and device languages without supplied overrides", () => {
	const getElementById = vi.fn().mockReturnValue({ textContent: '{"room":"welcome"}' });
	vi.stubGlobal("document", { getElementById });
	vi.stubGlobal("navigator", { languages: ["de-DE", "fr-CA"] });
	try {
		expect(readPageData(Type.Object({ room: Type.String() }))).toEqual({ room: "welcome" });
		expect(getElementById).toHaveBeenCalledWith("app-data");
		expect(preferredLanguage(["en", "fr"])).toBe("fr");
	} finally {
		vi.unstubAllGlobals();
	}
});

it("serves plain assets with the right cache policy and refuses directories or a file used as a parent", async () => {
	const { web, get } = await site();
	mkdirSync(join(web, "assets"), { recursive: true });
	mkdirSync(join(web, "assets", "folder.js"));
	writeFileSync(join(web, "site.css"), "main {}");
	const single = await get("/site.css");
	expect(await single.text()).toBe("main {}");
	expect(single.headers.get("cache-control")).toBe("no-cache");
	expect(single.headers.has("vary")).toBe(false);
	for (const suffix of ["css", "mjs", "json", "svg"]) {
		const file = `item.${suffix}`;
		writeFileSync(join(web, "assets", file), "data");
		const response = await get(`/assets/${file}`, { "accept-encoding": "identity" });
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toContain("immutable");
		expect(response.headers.has("vary")).toBe(suffix !== "svg");
		expect(response.headers.has("content-encoding")).toBe(false);
		expect(await response.text()).toBe("data");
	}
	expect((await get("/assets/folder.js")).status).toBe(404);
	expect((await get("/assets/item.css/child.js")).status).toBe(404);
});
it("serves a plain entry without startup data and diagnoses missing or invalid entries", async () => {
	const page: WebPage = { directory: null };
	const { web, get } = await site(page);
	expect((await get("/")).status).toBe(404);
	page.fallback = "<head></head>";
	expect(await (await get("/")).text()).toBe("<head></head>");
	page.directory = web;
	page.entry = "app.html";
	mkdirSync(join(web, "app.html"), { recursive: true });
	expect((await get("/")).status).toBe(500);
	rmSync(join(web, "app.html"), { recursive: true });
	writeFileSync(join(web, "app.html"), "<head></head>Welcome");
	expect(await (await get("/")).text()).toBe("<head></head>Welcome");
});

it("rejects a configured entry outside its public root before reading files", () => {
	const req = new IncomingMessage(new Socket()),
		res = new ServerResponse(req);
	try {
		expect(() => serveWebPage(res, { directory: null, entry: "../index.html" })).toThrow("Invalid page name");
		expect(res.headersSent).toBe(false);
	} finally {
		res.destroy();
		req.destroy();
	}
});
