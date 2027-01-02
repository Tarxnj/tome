import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
import * as install from "../server/install.js";
import { sourceUpdates } from "../server/source-updates.js";

const source = { repository: "https://github.com/example/tome.git", installed: "a".repeat(40), latest: "b".repeat(40) };
async function setup() {
	const home = await mkdtemp(join(tmpdir(), "tome-updates-"));
	const check = vi.spyOn(install, "checkSourceUpdate").mockResolvedValue(source);
	const apply = vi.spyOn(install, "installApp").mockImplementation(async (_paths, _app, _source, _desktop, update) => {
		update?.building?.();
		await update?.beforeActivate();
	});
	const restart = vi.fn(async () => {});
	const ready = vi.fn(async () => true);
	const host = await createTomeServer({
		dataDir: home,
		webDistDir: null,
		port: 0,
		appExtensions: [sourceUpdates(ready, restart)],
	});
	onTestFinished(async () => {
		await host.close();
		vi.restoreAllMocks();
		await rm(home, { force: true, recursive: true });
	});
	const url = `${host.url}/api/installation/updates`;
	const headers = { "x-tome-token": host.token, "content-type": "application/json" };
	const send = (body: unknown) => fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
	const status = async () => (await fetch(url, { headers })).json();
	const update = () => send({ action: "install", commit: source.latest });
	return { host, headers, url, send, status, check, apply, restart, ready, update };
}

it("checks main automatically without installing and only accepts the checked commit from the host", async () => {
	const { host, url, headers, send, status, check, apply, update, restart } = await setup();
	expect(await (await fetch(`${host.url}/api/bootstrap`, { headers })).json()).toMatchObject({ sourceUpdates: true });
	expect((await fetch(url)).ok).toBe(false);
	expect((await update()).status).toBe(409);
	expect((await send({ action: "poll" })).ok).toBe(true);
	await expect.poll(status).toMatchObject({ state: "available", ...source });
	await send({ action: "poll" });
	expect(check).toHaveBeenCalledOnce();
	expect((await send({ action: "install", commit: "1".repeat(40) })).status).toBe(409);
	expect((await send({ action: "install", commit: source.latest, repository: "https://example.org" })).status).toBe(
		400,
	);
	expect(apply).not.toHaveBeenCalled();
	expect((await update()).status).toBe(202);
	await expect.poll(status).toMatchObject({ state: "restarting" });
	await expect.poll(() => restart.mock.calls.length).toBe(1);
	expect((await update()).status).toBe(409);
	expect(apply).toHaveBeenCalledOnce();
});

it("keeps running jobs and approvals intact, cancels without a restart and waits for work started during a build", async () => {
	const { send, ready, apply, update, status, restart } = await setup();
	await send({ action: "check" });
	await expect.poll(status).toMatchObject({ state: "available" });
	ready.mockResolvedValue(false);
	await update();
	await expect.poll(status).toMatchObject({ state: "waiting" });
	expect(apply).not.toHaveBeenCalled();
	expect((await update()).status).toBe(409);
	expect((await send({ action: "cancel" })).ok).toBe(true);
	await expect.poll(status).toMatchObject({ state: "available" });
	expect(restart).not.toHaveBeenCalled();
	ready.mockResolvedValueOnce(true);
	await update();
	await expect.poll(status).toMatchObject({ state: "waiting" });
	expect(apply).toHaveBeenCalledOnce();
	expect(restart).not.toHaveBeenCalled();
	ready.mockResolvedValue(true);
	await expect.poll(() => restart.mock.calls.length, { timeout: 4500 }).toBe(1);
});

it("recovers from offline checks, a failed build and being up to date without leaking command output", async () => {
	const { check, send, status, apply, restart, update } = await setup();
	check.mockRejectedValueOnce(new Error("private failure"));
	await send({ action: "check" });
	await expect.poll(status).toEqual({ state: "failed", reason: "check" });
	await send({ action: "check" });
	await expect.poll(status).toMatchObject({ state: "available" });
	apply.mockRejectedValueOnce(new Error("private build output"));
	await update();
	await expect.poll(status).toEqual({ state: "failed", reason: "install" });
	check.mockResolvedValueOnce({ ...source, installed: source.latest });
	await send({ action: "check" });
	await expect.poll(status).toMatchObject({ state: "current", installed: source.latest });
	expect((await update()).status).toBe(409);
	expect(restart).not.toHaveBeenCalled();
});

it("reports a failed restart separately and never repeats an installed update", async () => {
	const { send, status, apply, restart, update } = await setup();
	restart.mockRejectedValueOnce(new Error("Window unavailable"));
	await send({ action: "poll" });
	await expect.poll(status).toMatchObject({ state: "available" });
	expect((await update()).status).toBe(202);
	await expect.poll(status).toEqual({ state: "failed", reason: "restart" });
	expect((await send({ action: "cancel" })).status).toBe(409);
	expect((await update()).status).toBe(409);
	expect(apply).toHaveBeenCalledOnce();
});

it("cancels the installer when the window closes", async () => {
	const { host, send, status, apply, update, restart } = await setup();
	let cancelled = false;
	apply.mockImplementationOnce(async (_paths, _app, _source, _desktop, request) => {
		request?.building?.();
		await new Promise<void>((resolve) =>
			request?.signal?.addEventListener("abort", () => {
				cancelled = true;
				resolve();
			}),
		);
	});
	await send({ action: "poll" });
	await expect.poll(status).toMatchObject({ state: "available" });
	await update();
	await expect.poll(status).toMatchObject({ state: "building" });
	await host.close();
	expect(cancelled).toBe(true);
	expect(restart).not.toHaveBeenCalled();
});
