import { expect, it, vi } from "vitest";
import { formatBytes, formatClockTime, formatRelativeTime } from "../../web/src/lib/display-format.js";

it("uses the expected file size units at each boundary", () => {
	expect([0, 1023, 1024, 1536, 1048576].map(formatBytes)).toEqual(["0 B", "1023 B", "1.0 KB", "1.5 KB", "1.0 MB"]);
});

it("leaves missing timestamps blank and switches from relative time to a calendar date", () => {
	for (const value of [undefined, null, "invalid"]) {
		expect(formatRelativeTime(value)).toBe("");
		expect(formatClockTime(value)).toBe("");
	}
	const now = Date.UTC(2026, 6, 10, 10);
	const clock = vi.spyOn(Date, "now").mockReturnValue(now);
	try {
		const date = (seconds: number) => new Date(now - seconds * 1000);
		expect([44, 45, 3600, 86400].map((seconds) => formatRelativeTime(date(seconds).toISOString()))).toEqual([
			"just now",
			"1m ago",
			"1h ago",
			"1d ago",
		]);
		const old = date(7 * 86400);
		expect(formatRelativeTime(old.toISOString())).toBe(
			old.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
		);
		expect(formatClockTime(old.toISOString())).toBe(
			old.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
		);
	} finally {
		clock.mockRestore();
	}
});
