import { mkdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { expect, it } from "vitest";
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
			expect(response.headers.get("content-type")).toMatch(ext === "js" ? /javascript/ : /application\/json/);
			expect(await response.text()).toBe(raw);
		}
	} finally {
		await app.dispose();
		await rm(dir, { recursive: true, force: true });
	}
});
