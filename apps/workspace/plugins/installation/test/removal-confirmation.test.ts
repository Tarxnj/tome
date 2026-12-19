import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
import { backgroundEnabled } from "../server/background.js";
import { installApp, installedAt, removeInstall } from "../server/install.js";
import { installationApp, manage } from "../server/maintenance.js";

const home = await vi.hoisted(async () => {
	const { mkdtemp } = await import("node:fs/promises");
	const { join } = await import("node:path");
	const { tmpdir } = await import("node:os");
	return mkdtemp(join(tmpdir(), "tome-confirm-"));
});
const terminal = vi.hoisted(() => ({ question: vi.fn(), close: vi.fn() }));
vi.mock("node:readline/promises", () => ({ createInterface: () => terminal }));
vi.mock("../server/background.js", () => ({ backgroundEnabled: vi.fn(() => false) }));
vi.mock("../server/install.js", () => {
	return {
		installPaths: () => ({ data: home }),
		installedAt: vi.fn(() => true),
		checkData: vi.fn(),
		installApp: vi.fn(),
		removeInstall: vi.fn(),
	};
});
afterAll(() => rmSync(home, { recursive: true, force: true }));
beforeEach(() => {
	vi.spyOn(process, "stdin", "get").mockReturnValue(Object.assign(Object.create(process.stdin), { isTTY: true }));
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

it("requires the matching confirmation and releases the terminal after a timeout", async () => {
	const stop = vi.fn();
	terminal.question
		.mockResolvedValueOnce("REMOVE tome")
		.mockRejectedValueOnce(new DOMException("Expired", "AbortError"));
	expect(await manage("erase", stop)).toMatch(/Cancelled/);
	expect(await manage("restart", stop)).toMatch(/Cancelled/);
	expect(terminal.close).toHaveBeenCalledTimes(2);
	expect(stop).not.toHaveBeenCalled();
	expect(removeInstall).not.toHaveBeenCalled();
});
it("keeps unmanaged and supervised installations out of the update path", async () => {
	vi.mocked(installedAt).mockReturnValueOnce(false);
	await expect(manage("update")).rejects.toThrow(/managed installation/);
	vi.mocked(backgroundEnabled).mockReturnValueOnce(true);
	await expect(manage("update")).rejects.toThrow(/background disable/);
	expect(terminal.question).not.toHaveBeenCalled();
});
it("releases the maintenance lock on a failed update and distinguishes a backup from removal", async () => {
	terminal.question
		.mockResolvedValueOnce("UPDATE tome")
		.mockResolvedValueOnce("BACKUP tome")
		.mockResolvedValueOnce("RESTART tome");
	vi.mocked(installApp).mockImplementationOnce(() => {
		throw new Error("Build failed");
	});
	await expect(manage("update")).rejects.toThrow("Build failed");
	vi.mocked(removeInstall).mockReturnValueOnce(join(home, "backup"));
	const stop = vi.fn();
	expect(await manage("backup", stop)).toContain(join(home, "backup"));
	expect(await manage("restart", stop)).toMatch(/Restarting/);
	expect(stop).toHaveBeenCalledTimes(2);
	expect(removeInstall).toHaveBeenCalledTimes(1);
});
it("serializes host confirmations and accepts a new request after cancellation", async () => {
	const stop = vi.fn();
	const host = await createTomeServer({
		port: 0,
		webDistDir: null,
		dataDir: join(home, "host"),
		useLock: false,
		appExtensions: [installationApp(stop, [], () => 4188)],
	});
	const pending = Promise.withResolvers<string>();
	try {
		const ask = () =>
			fetch(`${host.url}/api/installation`, {
				method: "POST",
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				body: JSON.stringify({ action: "remove" }),
			});
		terminal.question.mockReturnValueOnce(pending.promise).mockResolvedValueOnce("REMOVE tome");
		const first = ask();
		await expect.poll(() => terminal.question.mock.calls.length).toBe(1);
		expect((await ask()).status).toBe(409);
		pending.resolve("");
		expect((await first).status).toBe(200);
		expect(stop).not.toHaveBeenCalled();
		expect((await ask()).status).toBe(202);
		await expect.poll(() => vi.mocked(removeInstall).mock.calls.length).toBe(1);
		expect(stop).toHaveBeenCalledOnce();
	} finally {
		pending.resolve("");
		await host.close();
	}
});

it("finishes the request before waiting for its own server to close", async () => {
	const closed = vi.fn();
	const host = await createTomeServer({
		port: 0,
		webDistDir: null,
		dataDir: join(home, "close-host"),
		useLock: false,
		appExtensions: [
			installationApp(
				async () => {
					await host.close();
					closed();
				},
				[],
				() => 4188,
			),
		],
	});
	terminal.question.mockResolvedValueOnce("REMOVE tome");
	try {
		const response = await fetch(`${host.url}/api/installation`, {
			method: "POST",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify({ action: "remove" }),
		});
		expect(response.status).toBe(202);
		await response.text();
		await expect.poll(() => closed.mock.calls.length, { timeout: 2000 }).toBe(1);
		expect(removeInstall).toHaveBeenCalledOnce();
	} finally {
		await host.close();
	}
});
