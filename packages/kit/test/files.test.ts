import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { fileRevision, readStableFile, watchFiles } from "@tome/kit/files";

vi.mock("node:fs", async (original) => ({ ...(await original<typeof fs>()) }));
vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof fsp>()) }));

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

async function folder() {
	const root = await fsp.realpath(await fsp.mkdtemp(join(tmpdir(), "tome-files-")));
	onTestFinished(() => fsp.rm(root, { recursive: true, force: true }));
	return root;
}

it("bounds reads, checks revisions and refuses linked or truncated files", async () => {
	const root = await folder();
	const path = join(root, "entry");
	await fsp.writeFile(path, "☀");
	const version = fileRevision(await fsp.stat(path, { bigint: true }));
	expect(await readStableFile(path, 1, version)).toEqual(Buffer.from("☀"));
	await expect(readStableFile(path, 1, "other")).rejects.toThrow("changed");
	await expect(readStableFile(path, 0)).rejects.toThrow("exceeds");
	await expect(readStableFile(path, -1)).rejects.toThrow(RangeError);
	const link = join(root, "other");
	await fsp.link(path, link);
	await expect(readStableFile(path, 1)).rejects.toThrow("regular file");
	await fsp.unlink(link);
	vi.spyOn(fsp, "realpath").mockImplementationOnce(async () => {
		await fsp.truncate(path, 0);
		return path;
	});
	await expect(readStableFile(path, 1)).rejects.toThrow("changed");
});

it.skipIf(process.platform === "win32")(
	"rechecks the file at the requested path when a build replaces its parent",
	async () => {
		const root = await folder();
		const dir = join(root, "dist");
		const page = join(dir, "page");
		await fsp.mkdir(dir);
		await fsp.writeFile(page, "old");
		vi.spyOn(fsp, "realpath").mockImplementationOnce(async () => {
			await fsp.rename(dir, join(root, "previous"));
			await fsp.mkdir(dir);
			await fsp.writeFile(page, "new");
			return page;
		});
		await expect(readStableFile(page, 1)).rejects.toThrow("changed");
		expect((await readStableFile(page, 1)).toString()).toBe("new");
	},
);

it("shares watches, observes missing parents and follows a rebuild without a resubscribe", async () => {
	const root = await folder();
	const dir = join(root, "assets");
	const refresh = vi.fn();
	const report = vi.fn();
	using files = watchFiles(root, { delayMs: 10, onChange: refresh, onError: report });
	files.track("assets/site.css");
	files.track("assets/theme.css");
	const page = join(dir, "site.css");
	await fsp.mkdir(dir);
	await fsp.writeFile(page, "1");
	await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
	await wait(40);
	refresh.mockClear();
	await fsp.writeFile(join(dir, "other.css"), "skip");
	await wait(50);
	expect(refresh).not.toHaveBeenCalled();
	await fsp.writeFile(page, "2");
	await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
	if (process.platform !== "win32") {
		await wait(30);
		refresh.mockClear();
		await fsp.rename(dir, join(root, "previous"));
		await fsp.mkdir(dir);
		await fsp.writeFile(page, "new");
		await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
		await wait(50);
		refresh.mockClear();
		await fsp.writeFile(page, "second");
		await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
	}
	expect(report).not.toHaveBeenCalled();
	const before = files.signal;
	files.clear();
	expect(before.aborted).toBe(true);
	expect(files.signal.aborted).toBe(false);
	refresh.mockClear();
	await fsp.writeFile(page, "ignored");
	await wait(40);
	expect(refresh).not.toHaveBeenCalled();
});

function muteFirstWatch() {
	const nativeWatch = fs.watch;
	return vi.spyOn(fs, "watch").mockImplementationOnce((path) => nativeWatch(path, { persistent: false }));
}

it("finds a missing asset folder even when the parent never reports its creation", async () => {
	const root = await folder();
	const watch = muteFirstWatch();
	const refresh = vi.fn();
	const report = vi.fn();
	vi.useFakeTimers();
	using files = watchFiles(root, { delayMs: 10, onChange: refresh, onError: report });
	files.track("assets/css/site.css");
	files.track("assets/css/theme.css");
	vi.advanceTimersByTime(250);
	expect(refresh).not.toHaveBeenCalled();
	const dir = join(root, "assets", "css");
	await fsp.mkdir(dir, { recursive: true });
	await fsp.writeFile(join(dir, "site.css"), "ready");
	vi.advanceTimersByTime(1000);
	expect(refresh).toHaveBeenCalledTimes(1);
	const child = watch.mock.results.at(-1);
	if (child?.type !== "return") throw new Error("Missing asset watch");
	child.value.emit("change", "change", "theme.css");
	vi.advanceTimersByTime(50);
	expect(refresh).toHaveBeenCalledTimes(2);
	expect(report).not.toHaveBeenCalled();
});

it.each(["clear", "close"] as const)("stops waiting for missing folders on %s", async (action) => {
	const root = await folder();
	const watch = vi.spyOn(fs, "watch");
	const refresh = vi.fn();
	vi.useFakeTimers();
	using files = watchFiles(root, { onChange: refresh, onError: vi.fn() });
	files.track("missing/page");
	files[action]();
	await fsp.mkdir(join(root, "missing"));
	vi.advanceTimersByTime(60_000);
	expect(watch).toHaveBeenCalledTimes(1);
	expect(refresh).not.toHaveBeenCalled();
});

it.each(["clear", "close"] as const)("stops tracking descendants on %s from a watch error handler", async (action) => {
	const root = await folder();
	await fsp.mkdir(join(root, "assets"));
	const watch = vi.spyOn(fs, "watch").mockImplementationOnce(() => {
		throw new Error("No root watch");
	});
	using files = watchFiles(root, {
		onChange: vi.fn(),
		onError: () => files[action](),
	});
	files.track("assets/site.css");
	expect(watch).toHaveBeenCalledTimes(1);
});

it("reports a failed retry once and forgets the missing directory", async () => {
	const root = await folder();
	const watch = muteFirstWatch();
	const refresh = vi.fn();
	const report = vi.fn();
	vi.useFakeTimers();
	using files = watchFiles(root, { onChange: refresh, onError: report });
	files.track("missing/site.css");
	watch.mockImplementationOnce(() => {
		throw new Error("No asset watch");
	});
	await fsp.mkdir(join(root, "missing"));
	vi.advanceTimersByTime(60_000);
	expect(report).toHaveBeenCalledTimes(1);
	expect(watch).toHaveBeenCalledTimes(2);
	expect(refresh).not.toHaveBeenCalled();
});

it("checks a newly missing folder promptly when another one is still absent", async () => {
	const root = await folder();
	muteFirstWatch();
	const refresh = vi.fn();
	vi.useFakeTimers();
	using files = watchFiles(root, { onChange: refresh, onError: vi.fn() });
	files.track("unbuilt/page");
	vi.advanceTimersByTime(60_000);
	files.track("build/page");
	await fsp.mkdir(join(root, "build"));
	vi.advanceTimersByTime(1000);
	expect(refresh).toHaveBeenCalledOnce();
	vi.advanceTimersByTime(60_000);
	expect(refresh).toHaveBeenCalledOnce();
});

it("skips the remaining retries when an error closes the view", async () => {
	const root = await folder();
	const watch = muteFirstWatch();
	const refresh = vi.fn();
	vi.useFakeTimers();
	using files = watchFiles(root, { onChange: refresh, onError: () => files.close() });
	files.track("first/page");
	files.track("second/page");
	watch.mockImplementationOnce(() => {
		throw new Error("Watch failed");
	});
	await fsp.mkdir(join(root, "first"));
	await fsp.mkdir(join(root, "second"));
	vi.advanceTimersByTime(1000);
	expect(files.signal.aborted).toBe(true);
	expect(watch).toHaveBeenCalledTimes(2);
	expect(refresh).not.toHaveBeenCalled();
});

it("ignores parent echoes while the child folder has its own watcher", async () => {
	const root = await folder();
	await fsp.mkdir(join(root, "assets"));
	const watch = vi.spyOn(fs, "watch");
	const refresh = vi.fn();
	using files = watchFiles(root, { delayMs: 0, onChange: refresh, onError: vi.fn() });
	files.track("assets/site.css");
	const [parent, child] = watch.mock.results;
	if (parent?.type !== "return" || child?.type !== "return") throw new Error("Missing watches");
	vi.useFakeTimers();
	parent.value.emit("change", "change", "assets");
	child.value.emit("change", "rename", "other.css");
	vi.runAllTimers();
	expect(refresh).not.toHaveBeenCalled();
	child.value.emit("change", "change", "site.css");
	vi.runAllTimers();
	expect(refresh).toHaveBeenCalledTimes(1);
	parent.value.emit("change", "rename", "assets");
	vi.runAllTimers();
	expect(refresh).toHaveBeenCalledTimes(2);
	expect(watch).toHaveBeenCalledTimes(3);
});

it("drops stale notices, reports unavailable watches and retries on the next read", async () => {
	const root = await folder();
	const warn = vi.fn(),
		refresh = vi.fn();
	const watcher = vi.spyOn(fs, "watch").mockImplementationOnce(() => {
		throw new Error("out of handles");
	});
	using files = watchFiles(root, { onChange: refresh, onError: warn, delayMs: 10 });
	files.track("index");
	files.track("index");
	files.track("other");
	const event = watcher.mock.results[1];
	if (event?.type !== "return") throw new Error("Missing monitor");
	event.value.emit("error", new Error("lost handle"));
	event.value.emit("error", new Error("late"));
	event.value.emit("change", "change", "index");
	files.track("index");
	expect(warn).toHaveBeenCalledTimes(2);
	expect(watcher).toHaveBeenCalledTimes(3);
	const next = watcher.mock.results[2];
	if (next?.type !== "return") throw new Error("Missing second monitor");
	next.value.emit("change", "change", null);
	await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
	next.value.emit("change", "change", "index");
	const before = files.signal;
	files.close();
	files.clear();
	expect(before.aborted).toBe(true);
	expect(files.signal).toBe(before);
	await wait(30);
	expect(refresh).toHaveBeenCalledTimes(1);
	expect(() => files.track("late")).toThrow("closed");
});

it("rejects outside paths and limits the watch set without dropping existing targets", async () => {
	const root = await folder();
	const warn = vi.fn(),
		onChange = vi.fn();
	expect(() => watchFiles(root, { onChange, onError: warn, delayMs: -1 })).toThrow(RangeError);
	using files = watchFiles(root, { onChange, onError: warn, maxPaths: 1, delayMs: 5 });
	expect(() => files.track(root)).toThrow("file in the watched folder");
	expect(() => files.track("../file")).toThrow("file in the watched folder");
	files.track("saved");
	files.track("saved");
	files.track("extra");
	files.track("one-more");
	expect(warn).toHaveBeenCalledTimes(1);
	await fsp.writeFile(join(root, "saved"), "change");
	await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
	files.clear();
	files.track("extra");
	await fsp.writeFile(join(root, "extra"), "change");
	await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
});

it.skipIf(process.platform === "win32")("declines a path with a directory link", async () => {
	const root = await folder();
	await fsp.mkdir(join(root, "other"));
	await fsp.symlink("other", join(root, "site"));
	const warn = vi.fn();
	using files = watchFiles(root, { onChange: vi.fn(), onError: warn });
	files.track("site/file.txt");
	expect(warn).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("canonical") }));
});

it.each(["clear", "close"] as const)(
	"skips a pending notification after %s in a reattach error handler",
	async (action) => {
		const root = await folder();
		await fsp.mkdir(join(root, "assets"));
		const watch = vi.spyOn(fs, "watch"),
			onChange = vi.fn();
		using files = watchFiles(root, {
			delayMs: 1,
			onChange,
			onError() {
				files[action]();
			},
		});
		files.track("assets/index");
		const initial = files.signal;
		const parent = watch.mock.results[0];
		if (parent?.type !== "return") throw new Error("Watch missing");
		vi.useFakeTimers();
		watch.mockImplementationOnce(() => {
			throw Error("closed by owner");
		});
		parent.value.emit("change", "rename", "assets");
		vi.runAllTimers();
		expect(initial.aborted).toBe(true);
		expect(onChange).not.toHaveBeenCalled();
	},
);
