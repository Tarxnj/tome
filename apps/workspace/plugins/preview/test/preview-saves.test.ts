import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { previewReloads } from "../server/preview-saves.js";

const project = join(process.cwd(), "preview");
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

it("respects the last of two viewers even when their updates land near the deadline", async () => {
	const reloads = previewReloads();
	const left = reloads.watch(project);
	const right = reloads.watch(project);
	for (const viewer of [left, right]) viewer.request("/my%20app.js");
	await advance(1);
	const since = Date.now();
	const ready = vi.fn();
	const pending = reloads.settleWrite(join(project, "my app.js"), since).then(ready);
	left.request("/my%20app.js");
	right.request("/other.js");
	await advance(480);
	expect(ready).not.toHaveBeenCalled();
	right.request("/my%20app.js");
	await advance(64);
	expect(ready).not.toHaveBeenCalled();
	await advance(1);
	await pending;
	expect(ready).toHaveBeenCalledOnce();
	await reloads.settleWrite(join(project, "my app.js"), since);
});

it("releases a pending save when the viewer closes or the page never requests the update", async () => {
	const reloads = previewReloads();
	const page = reloads.watch(project);
	const index = join(project, "index.html");
	page.request("/");
	await advance(1);
	const since = Date.now();
	const ready = vi.fn();
	const timeout = reloads.settleWrite(index, since).then(ready);
	await advance(499);
	expect(ready).not.toHaveBeenCalled();
	await advance(1);
	await timeout;
	await reloads.settleWrite(index, since);
	const pending = reloads.settleWrite(index, Date.now());
	page.close();
	await pending;
	await reloads.settleWrite(index, Date.now());
	expect(vi.getTimerCount()).toBe(0);
});

it("only waits for recent assets from the corresponding project", async () => {
	const reloads = previewReloads();
	const page = reloads.watch(project);
	page.request("/old.ts");
	for (let i = 0; i < 512; i++) page.request(`/module-${i}.ts`);
	for (const invalid of ["/bad%", "/%2e%2e/file", "/%5cfile", "/%00file"]) page.request(invalid);
	await advance(1);
	const since = Date.now();
	await reloads.settleWrite(join(project, "old.ts"), since);
	await reloads.settleWrite(join(project, "..", "file"), since);
	await reloads.settleWrite(join(project, "bad%"), since);
	await reloads.settleWrite(join(project, "different", "module-511.ts"), since);
	const file = join(project, "module-511.ts");
	page.request("/module-511.ts");
	const pending = reloads.settleWrite(file, since);
	await advance(65);
	await pending;
	await reloads.settleWrite(file, since);
});
