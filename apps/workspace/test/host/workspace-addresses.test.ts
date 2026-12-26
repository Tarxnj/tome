import { expect, it, vi } from "vitest";
import { assertPublicHttpUrl, isBlockedHostOrUrl } from "../../src/security.js";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup }));

it("rechecks changed host addresses and refuses mixed or empty DNS results", async () => {
	const url = "https://docs.example.test/page";
	lookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]);
	expect((await assertPublicHttpUrl(url)).href).toBe(url);
	expect((await assertPublicHttpUrl(url)).hostname).toBe("docs.example.test");
	lookup.mockResolvedValueOnce([
		{ address: "93.184.216.34", family: 4 },
		{ address: "127.0.0.1", family: 4 },
	]);
	await expect(assertPublicHttpUrl(url, { bypassCache: true })).rejects.toThrow(/private/);
	await expect(assertPublicHttpUrl(url)).rejects.toThrow(/private/);
	lookup.mockResolvedValueOnce([{ address: "::1", family: 6 }]);
	await expect(assertPublicHttpUrl(url, { bypassCache: true })).rejects.toThrow(/IPv6/);
	lookup.mockResolvedValueOnce([]);
	await expect(assertPublicHttpUrl("https://empty.example.test")).rejects.toThrow(/no IP/);
	lookup.mockRejectedValueOnce(new Error("resolver offline"));
	await expect(assertPublicHttpUrl("https://offline.example.test")).rejects.toThrow(/resolve/);
	expect(isBlockedHostOrUrl("missing scheme")).toBeTruthy();
});

it("applies the lookup cache limit to declined destinations too", async () => {
	const address = "https://older.example.test";
	lookup.mockResolvedValue([{ address: "fe80::202", family: 6 }]);
	try {
		await expect(assertPublicHttpUrl(address)).rejects.toThrow(/IPv6/);
		const lookups = Array.from({ length: 512 }, (_, i) => assertPublicHttpUrl(`https://declined${i}.example.test`));
		const results = await Promise.allSettled(lookups);
		expect(results.every((result) => result.status === "rejected")).toBe(true);
		lookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]);
		expect((await assertPublicHttpUrl(address)).hostname).toBe("older.example.test");
	} finally {
		lookup.mockReset();
	}
});

it("declines a truncated mapped address from a resolver", async () => {
	lookup.mockResolvedValueOnce([{ address: "::ffff:7f00", family: 6 }]);
	await expect(assertPublicHttpUrl("https://missing-group.example.test")).rejects.toThrow(/IPv6/);
});
