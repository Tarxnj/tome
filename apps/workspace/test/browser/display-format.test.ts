import { createLabels } from "@tome/kit/messages";
import { PROVIDER_CATALOG } from "../../plugins/providers/provider-catalog.js";
import catalogue from "../../web/src/languages/fr/catalogue.js";
import fr from "../../web/src/languages/fr.js";
import { expect, it, vi } from "vitest";
import {
	formatBytes,
	formatClockTime,
	formatCost,
	formatRelativeTime,
	formatTokens,
	hasUsage,
} from "../../web/src/lib/display-format.js";

const en = { locale: "en", t: createLabels<keyof typeof fr>("en") } as const;
const french = { locale: "fr", t: createLabels<keyof typeof fr>("fr", fr) } as const;
it("covers the provider choices and descriptions shown by the app", () => {
	const labels = new Set<string>();
	for (const entry of PROVIDER_CATALOG) {
		if (entry.supportsOAuth || entry.supportsEndpoint) labels.add(entry.summary);
		if (entry.supportsOAuth && entry.oauthLabel) labels.add(entry.oauthLabel);
		if (entry.supportsApiKey) labels.add(entry.keySummary);
		if (entry.id === "custom-endpoint") labels.add(entry.name);
	}
	expect(new Set(Object.keys(catalogue))).toEqual(labels);
});

it("shows replies billed without token counts and preserves small charges", () => {
	expect(formatCost(1020.1, "de")).toMatch(/^1\.020,10\s\$/);
	expect(formatCost(0.0000002, "fr")).toMatch(/^<0,000001\s\$US$/);
	expect(hasUsage({ totalTokens: 0, cost: 0 })).toBe(false);
	expect(hasUsage({ totalTokens: 17, cost: 0 })).toBe(true);
	expect(hasUsage({ totalTokens: 0, cost: 0.13 })).toBe(true);
	expect([0, 1, 2].map((n) => formatTokens(n, en.t))).toEqual(["0 tokens", "1 token", "2 tokens"]);
	expect([1, 2].map((n) => formatTokens(n, french.t))).toEqual(["1 jeton", "2 jetons"]);
	expect([0, 0.0000002, 0.000003, 0.13].map((cost) => formatCost(cost, "en-US"))).toEqual([
		"$0.00",
		"<$0.000001",
		"$0.000003",
		"$0.13",
	]);
});

it("uses the expected file size units at each boundary", () => {
	expect([0, 1023, 1024, 1536, 1048576].map(formatBytes)).toEqual(["0 B", "1023 B", "1.0 KB", "1.5 KB", "1.0 MB"]);
});

it("leaves missing timestamps blank and switches from relative time to a calendar date", () => {
	for (const value of [undefined, null, "invalid"]) {
		expect(formatRelativeTime(value, en)).toBe("");
		expect(formatClockTime(value)).toBe("");
	}
	const now = Date.UTC(2026, 6, 10, 10);
	const clock = vi.spyOn(Date, "now").mockReturnValue(now);
	try {
		const date = (seconds: number) => new Date(now - seconds * 1000);
		expect([44, 45, 3600, 86400].map((seconds) => formatRelativeTime(date(seconds).toISOString(), en))).toEqual([
			"just now",
			"1m ago",
			"1h ago",
			"1d ago",
		]);
		expect(
			[44, 45, 3600, 86400].map((seconds) => formatRelativeTime(date(seconds).toISOString(), french, true)),
		).toEqual(["à l’instant", "1 min", "1 h", "1 j"]);
		expect(formatRelativeTime(date(3600).toISOString(), french)).toBe("il y a 1 h");
		const old = date(7 * 86400);
		expect(formatRelativeTime(old.toISOString(), en)).toBe(
			old.toLocaleDateString("en", { month: "short", day: "numeric" }),
		);
		expect(formatClockTime(old.toISOString())).toBe(
			old.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
		);
	} finally {
		clock.mockRestore();
	}
});
