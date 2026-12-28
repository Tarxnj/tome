import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createServer, request } from "node:http";
import { sendAppearance } from "../../src/http/web-assets.js";
import { createTomeServer } from "../../src/http/http-server.js";
import { mkdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { createTestHost } from "../../src/extensions/testing.js";

it.each(["js", "json"])("serves precompressed %s only when accepted, preserving the decoded content", async (ext) => {
	const dir = await mkdtemp(join(tmpdir(), "tome-assets-"));
	const app = await createTestHost({ webDistDir: dir });
	try {
		const assets = join(dir, "assets");
		await mkdir(assets);
		const raw =
			ext === "js" ? "const greeting = '你好';".repeat(120) : JSON.stringify({ name: "C++", scope: "source.cpp" });
		const file = `chunk.${ext}`;
		const compressed = brotliCompressSync(raw);
		await writeFile(join(assets, file), raw);
		const get = (encoding: string) => app.request(`/assets/${file}`, { headers: { "accept-encoding": encoding } });
		const fallback = await get("br");
		expect(await fallback.text()).toBe(raw);
		await writeFile(join(assets, `${file}.br`), compressed);
		for (const encoding of [
			"br",
			"gzip, br, deflate",
			"BR; q=0.5",
			"br;q=0",
			"gzip",
			"br; q=0.00, gzip",
			"identity",
		]) {
			const br = ["br", "gzip, br, deflate", "BR; q=0.5"].includes(encoding);
			const response = await get(encoding);
			expect(response.headers.get("content-encoding"), encoding).toBe(br ? "br" : null);
			expect(response.headers.get("content-length")).toBe(String(br ? compressed.length : Buffer.byteLength(raw)));
			expect(response.headers.get("vary")).toMatch(/accept-encoding/i);
			expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
			expect(response.headers.get("content-type")).toMatch(ext === "js" ? /javascript/ : /application\/json/);
			expect(await response.text()).toBe(raw);
		}
		await writeFile(join(assets, `${file}.gz`), gzipSync(raw));
		for (const [accept, expected] of [
			["gzip", "gzip"],
			["gzip;q=0.8, br;q=0.2", "gzip"],
			["br;q=0.8, identity;q=1", null],
			["*;q=1, br;q=0", "gzip"],
			["gzip;q=1, br;q=1", "br"],
		] as const) {
			const response = await get(accept);
			expect(response.headers.get("content-encoding"), accept).toBe(expected);
			expect(await response.text()).toBe(raw);
		}
		const refused = await get("identity;q=0, *;q=0");
		expect(refused.status).toBe(406);
		expect(refused.headers.get("vary")).toMatch(/accept-encoding/i);
		expect(await refused.text()).toBe("");
	} finally {
		await app.dispose();
		await rm(dir, { recursive: true, force: true });
	}
});

it("keeps missing assets distinct from desktop navigation and malformed addresses", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-web-entry-"));
	const app = await createTestHost({ webDistDir: dir });
	try {
		expect((await app.request("/")).status).toBe(404);
		await writeFile(join(dir, "index.html"), "<head></head><body>Desktop</body>");
		expect((await app.request("/chat/test")).status).toBe(200);
		expect((await app.request("/%EA")).status).toBe(400);
		const invalid = await new Promise<number | undefined>((resolve, reject) => {
			const req = request({ hostname: app.host.host, port: app.host.port, path: "//[" }, (res) => {
				res.resume();
				resolve(res.statusCode);
			});
			req.on("error", reject);
			req.end();
		});
		expect(invalid).toBe(400);
		expect((await app.request("/api/devices/missing")).status).toBe(404);
		const missing = await app.request("/assets/removed.js");
		expect(missing.status).toBe(404);
		expect(await missing.text()).not.toContain("Desktop");
	} finally {
		await app.dispose();
		await rm(dir, { recursive: true, force: true });
	}
});

it("returns an unavailable page when guest files are missing or incomplete", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-web-guest-"));
	const webDistDir = join(dataDir, "dist");
	await mkdir(webDistDir);
	const host = await createTomeServer({
		dataDir,
		webDistDir,
		port: 0,
		phone: { origin: "https://guest.test", port: 0, sharing: true },
	});
	try {
		const visit = () =>
			fetch(`http://127.0.0.1:${host.phonePort}/share/11111111-1111-1111-1111-111111111111`, {
				signal: AbortSignal.timeout(1800),
			});
		expect((await visit()).status).toBe(404);
		await mkdir(join(webDistDir, "guest.html"));
		expect((await visit()).status).toBe(404);
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it("finishes a failed page request and keeps the next agent card request usable", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-web-retry-"));
	const app = await createTestHost({ webDistDir: dir });
	try {
		await mkdir(join(dir, "index.html"));
		expect((await app.request("/")).status).toBe(500);
		const index = join(dir, "index.html");
		await rm(index, { recursive: true });
		await writeFile(index, "<head></head><main>Ready</main>");
		const read = fs.readFileSync;
		const failure = vi.spyOn(fs, "readFileSync").mockImplementation((file, options) => {
			if (file === index) throw new Error("Private storage path");
			return read(file, options);
		});
		try {
			syncBuiltinESMExports();
			const response = await app.request("/");
			expect(response.status).toBe(500);
			expect(await response.text()).toBe("Internal server error");
		} finally {
			failure.mockRestore();
			syncBuiltinESMExports();
		}
		expect(await (await app.request("/")).text()).toContain("<main>Ready</main>");
		vi.spyOn(app.host.db, "listAgents").mockRejectedValueOnce(new Error("Storage offline"));
		const card = () => app.request("/.well-known/agent-card.json");
		const failed = await card();
		expect(failed.status).toBe(500);
		expect(await failed.json()).toEqual({ error: "Agent card unavailable." });
		expect((await card()).status).toBe(200);
	} finally {
		await app.dispose();
		await rm(dir, { recursive: true, force: true });
	}
});

it("serves an optional stylesheet only from a usable theme directory", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-web-appearance-"));
	const storage = join(dir, "themes");
	await mkdir(storage);
	const server = createServer((_, res) => {
		try {
			sendAppearance(res, storage);
		} catch {
			res.writeHead(500);
			res.end();
		}
	});
	try {
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const addr = server.address();
		if (!addr || typeof addr === "string") throw new Error("Missing address");
		const get = () => fetch(`http://127.0.0.1:${addr.port}`);
		const missing = await get();
		expect(missing.status).toBe(200);
		expect(await missing.text()).toBe("");
		const css = ":root { --accent: green; }";
		await writeFile(join(storage, "appearance.css"), css);
		expect(await (await get()).text()).toBe(css);
		await rm(storage, { recursive: true });
		expect.soft((await get()).status).toBe(500);
		await writeFile(storage, "invalid");
		expect((await get()).status).toBe(500);
	} finally {
		await new Promise((resolve) => server.close(resolve));
		await rm(dir, { recursive: true, force: true });
	}
});
