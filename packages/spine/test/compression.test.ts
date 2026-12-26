import { expect, it } from "vitest";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { assetEncoding, compressAsset } from "@tome/spine/compression";

it("preserves the exact byte range of generated assets in each encoding", async () => {
	const pool = Buffer.from(`exclude start${"りんご🌟🍏".repeat(500)}exclude end`);
	const text = pool.subarray(13, -11);
	const copies = await compressAsset(text);
	expect(brotliDecompressSync(copies.br)).toEqual(text);
	expect(gunzipSync(copies.gzip)).toEqual(text);
	expect(copies.br.length).toBeLessThan(text.length);
	expect(copies.gzip.length).toBeLessThan(text.length);
});

it("selects only an available representation and respects explicit exclusions", () => {
	const select = (header?: string) => assetEncoding(header, () => true);
	expect(select()).toBe("identity");
	expect(select("")).toBe("identity");
	expect(select("GZip, BR; q=1.000")).toBe("br");
	expect(select("br; q=0, *;q=0.8")).toBe("gzip");
	expect(select("br;q=0.51, GZIP;q=0.510, *;q=1")).toBe("br");
	expect(select("br;q=0.2, gzip; q=0.9")).toBe("gzip");
	expect(select("br;q=0.6, identity;q=0.8")).toBe("identity");
	expect(select("br;q=1.1, gzip;q=-1")).toBe("identity");
	expect(select("br;q=0,br, gzip;q=0, *;q=0")).toBeUndefined();
	expect(select("*;q=0, identity;q=1")).toBe("identity");
	expect(select("gzip;q=0.1, identity;q=0, *;q=0")).toBe("gzip");
	expect(select("identity;q=0, deflate")).toBeUndefined();
	expect(assetEncoding("br, gzip;q=0.4", (code) => code === "gzip")).toBe("gzip");
	expect(assetEncoding("gzip, br", () => false)).toBe("identity");
	expect(assetEncoding("identity;q=0, *", () => false)).toBeUndefined();
});
