import { readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nativeKeys from "../../../src/storage/system-keychain.js";
import { setKeyStorage } from "../../../src/storage/workspace-key.js";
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
const system = vi.hoisted(() => ({ platform: "linux" }));
const terminal = vi.hoisted(() => ({ question: vi.fn(), close: vi.fn() }));
vi.mock("node:readline/promises", () => ({ createInterface: () => terminal }));
vi.mock("../server/background.js", () => ({ backgroundEnabled: vi.fn(() => false) }));
vi.mock("../server/install.js", () => {
	return {
		installPaths: () => ({
			data: home,
			bin: join(home, "tome"),
			get platform() {
				return system.platform;
			},
		}),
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
it("erases the keychain entry only after removing the data and never exports a key to erase it", async () => {
	const file = join(home, "master.key");
	const key = Buffer.alloc(32, 19).toString("base64");
	let stored: string | null = null;
	const remove = vi.fn(async () => {
		stored = null;
		return true;
	});
	vi.spyOn(nativeKeys, "systemKeychain").mockImplementation(() => ({
		read: () => stored,
		get: async () => stored,
		put: async (value) => {
			stored = value;
		},
		remove,
	}));
	writeFileSync(file, key, { mode: 0o600 });
	try {
		await setKeyStorage(home, "keychain");
		terminal.question.mockResolvedValue("ERASE tome");
		vi.mocked(removeInstall).mockImplementationOnce(() => {
			throw new Error("Delete failed");
		});
		await expect(manage("erase")).rejects.toThrow("Delete failed");
		expect(remove).not.toHaveBeenCalled();
		expect(readFileSync(file, "utf8")).toMatch(/^tome-keychain-v1:/);
		vi.mocked(removeInstall).mockImplementationOnce(() => {
			expect(readFileSync(file, "utf8")).toMatch(/^tome-keychain-v1:/);
			rmSync(file);
			return undefined;
		});
		expect(await manage("erase")).toBe("tome removed.");
		expect(remove).toHaveBeenCalledOnce();
		expect(stored).toBeNull();
	} finally {
		rmSync(file, { force: true });
		terminal.question.mockReset();
	}
});

it("keeps file-backed removal independent of the OS and reports a failed keychain cleanup after erase", async () => {
	const file = join(home, "master.key");
	const item = {
		read: () => null,
		get: vi.fn(async (): Promise<string | null> => null),
		put: vi.fn(async () => {}),
		remove: vi.fn(async () => {
			throw new Error("private failure");
		}),
	};
	const native = vi.spyOn(nativeKeys, "systemKeychain").mockReturnValue(item);
	const record = Buffer.alloc(32, 20).toString("base64");
	writeFileSync(file, record, { mode: 0o600 });
	terminal.question.mockResolvedValue("ERASE tome");
	try {
		expect(await manage("erase")).toBe("tome removed.");
		expect(native).not.toHaveBeenCalled();
		item.get.mockResolvedValueOnce(null).mockResolvedValue(record);
		await setKeyStorage(home, "keychain");
		vi.mocked(removeInstall).mockImplementationOnce(() => {
			rmSync(file);
			return undefined;
		});
		await expect(manage("erase")).rejects.toThrow(/erased.+tome.workspace/);
		expect(item.remove).toHaveBeenCalledOnce();
	} finally {
		rmSync(file, { force: true });
		terminal.question.mockReset();
	}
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

it("releases the terminal on a failed confirmation and distinguishes a restarted update", async () => {
	const failure = new Error("Terminal disconnected");
	terminal.question
		.mockRejectedValueOnce(failure)
		.mockResolvedValueOnce("UPDATE tome")
		.mockResolvedValueOnce("UPDATE tome");
	await expect(manage("remove")).rejects.toBe(failure);
	expect(terminal.close).toHaveBeenCalledOnce();
	expect(await manage("update")).toContain("Start tome again");
	expect(await manage("update", async () => {})).toContain("Restarting");
	expect(installApp).toHaveBeenCalledTimes(2);
});

it("reports restart failures after the response, preserving the bound port", async () => {
	const code = process.exitCode;
	const original = Object.getOwnPropertyDescriptor(process, "execve");
	const fail = new Error("Restart unavailable");
	const replace = vi.fn(() => {
		throw fail;
	});
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	const stop = vi.fn(async () => {});
	const host = await createTomeServer({
		port: 0,
		webDistDir: null,
		dataDir: join(home, "restart-host"),
		useLock: false,
		appExtensions: [installationApp(stop, ["--session-workers", "--open"], () => 4282)],
	});
	const send = () =>
		fetch(`${host.url}/api/installation`, {
			method: "POST",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify({ action: "restart" }),
		});
	try {
		Object.defineProperty(process, "execve", { value: undefined, configurable: true });
		expect((await send()).status).toBe(409);
		expect(terminal.question).not.toHaveBeenCalled();
		Object.defineProperty(process, "execve", { value: replace, configurable: true });
		terminal.question
			.mockRejectedValueOnce(new Error("Read error"))
			.mockResolvedValueOnce("RESTART tome")
			.mockResolvedValueOnce("RESTART tome");
		expect((await send()).status).toBe(500);
		expect(stop).not.toHaveBeenCalled();
		const closed = new Error("Unable to close host");
		stop.mockRejectedValueOnce(closed);
		expect((await send()).status).toBe(202);
		await expect.poll(() => error.mock.calls.some(([err]) => err === closed)).toBe(true);
		expect(replace).not.toHaveBeenCalled();
		expect(process.exitCode).toBe(1);
		process.exitCode = code;
		error.mockClear();
		expect((await send()).status).toBe(202);
		await expect.poll(() => replace.mock.calls.length).toBe(1);
		expect(replace).toHaveBeenCalledWith(
			process.execPath,
			[process.execPath, join(home, "tome"), "--session-workers", "--port", "4282"],
			process.env,
		);
		expect(error).toHaveBeenCalledWith(fail);
		expect(process.exitCode).toBe(1);
	} finally {
		process.exitCode = code;
		if (original) Object.defineProperty(process, "execve", original);
		else Reflect.deleteProperty(process, "execve");
		await host.close();
	}
});

it("returns restart arguments to the managed Windows launcher and reports a lost IPC channel", async () => {
	const code = process.exitCode;
	const issue = new Error("Launcher closed");
	const notify = vi.fn((_message: unknown, ack: (error: Error | null) => void) => ack(null));
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	const stop = vi.fn(async () => {});
	const host = await createTomeServer({
		port: 0,
		webDistDir: null,
		dataDir: join(home, "ipc-host"),
		useLock: false,
		appExtensions: [installationApp(stop, ["--open", "--session-workers", "--port", "0"], () => 4201)],
	});
	const request = async () => {
		terminal.question.mockResolvedValueOnce("RESTART tome");
		const result = await fetch(`${host.url}/api/installation`, {
			method: "POST",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify({ action: "restart" }),
		});
		expect(result.status).toBe(202);
		expect(await result.json()).toMatchObject({ restarting: true });
	};
	try {
		system.platform = "win32";
		vi.stubGlobal("process", Object.create(process, { connected: { value: true }, send: { value: notify } }));
		await request();
		await expect.poll(() => notify.mock.calls.length).toBe(1);
		expect(notify.mock.calls[0]?.[0]).toEqual({
			type: "tome-restart",
			args: ["--session-workers", "--port", "4201"],
		});
		expect(stop).toHaveBeenCalledOnce();
		expect(error).not.toHaveBeenCalled();
		notify.mockImplementationOnce((_data, ack) => ack(issue));
		await request();
		await expect.poll(() => error.mock.calls.some(([e]) => e === issue)).toBe(true);
		expect(process.exitCode).toBe(1);
	} finally {
		system.platform = "linux";
		vi.unstubAllGlobals();
		process.exitCode = code;
		await host.close();
	}
});
