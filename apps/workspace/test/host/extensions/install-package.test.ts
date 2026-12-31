import { packageRepository } from "../../../plugins/extension-manager/test/package-repository.ts";
import { mkdtemp, rm, readFile, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { expect, it, onTestFinished } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

async function remote(sessionWorkers = false) {
	const root = await mkdtemp(join(tmpdir(), "tome-repo-"));
	const dataDir = join(root, "data");
	const { source: commit, marker } = await packageRepository(root);
	const open = () => createTomeServer({ port: 0, dataDir, webDistDir: null, sessionWorkers });
	let host = await open();
	onTestFinished(async () => {
		await host.close();
		await rm(root, { recursive: true, force: true });
	});
	const request = (path: string, body?: object) =>
		fetch(host.url + path, {
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			method: body ? "POST" : "GET",
			body: body ? JSON.stringify(body) : null,
		});
	const post = (body: object) => request("/api/plugin-packages", body);
	const modules = async () => (await request("/api/host-modules")).json();
	async function stage(version: string, broken = false) {
		const source = await commit(version, broken);
		const response = await post({ action: "stage", source });
		if (!response.ok) throw Error(`staging failed ${response.status} ${await response.text()}`);
		const { review, code, lastChange } = await response.json();
		expect(code).toContain(version);
		expect(code).toContain("@tome/server/v1");
		expect(review.source).toEqual(source);
		return { stage: review.stage, revision: review.revision, lastChange, action: "install" };
	}
	return {
		packages: join(dataDir, "modules", "packages"),
		commit,
		stage,
		post,
		modules,
		request,
		marker,
		restart: async () => {
			await host.close();
			host = await open();
		},
		value: async () => (await request("/api/extensions/test-post")).text(),
	};
}

it("updates the approved Git bundle across the service and UI, keeps the old version on a failed rollout and restores it after restart", async () => {
	const f = await remote();
	const proposal = await f.stage("1.0.0");
	expect(await f.modules()).toEqual([]);
	await expect(readFile(f.marker)).rejects.toMatchObject({ code: "ENOENT" });
	expect((await f.post({ ...proposal, revision: "f".repeat(64) })).status).toBe(409);
	expect((await f.post(proposal)).status).toBe(200);
	expect(await f.value()).toBe("1.0.0");
	expect((await f.post(proposal)).ok).toBe(false);
	const next = await f.stage("2.0.0");
	const stale = await f.stage("2.0.1");
	expect((await f.post(next)).status).toBe(200);
	expect((await f.post(stale)).status).toBe(409);
	expect((await f.post({ action: "discard", stage: stale.stage })).ok).toBe(true);
	expect((await f.post(await f.stage("3.0.0", true))).ok).toBe(false);
	expect(await f.value()).toBe("2.0.0");
	await f.restart();
	expect(await f.value()).toBe("2.0.0");
	expect(await (await f.request("/api/extension-views")).json()).toMatchObject({ ui: [{ html: "2.0.0" }] });
	const [item] = await f.modules();
	expect(
		(
			await f.request("/api/host-modules", {
				action: "rollback",
				sourceRevision: item.previous.hash,
				id: item.id,
				lastChange: item.lastChange,
			})
		).ok,
	).toBe(true);
	expect(await f.value()).toBe("1.0.0");
	expect((await f.request("/api/host-modules", { action: "remove", id: item.id })).ok).toBe(true);
	await f.restart();
	expect(await f.modules()).toEqual([]);
	expect((await f.post(await f.stage("4.0.0"))).status).toBe(200);
	expect(await f.value()).toBe("4.0.0");
}, 45_000);

it("loads the approved package using the host API on both the server and an idle worker", async () => {
	const f = await remote(true);
	const version = "1.0.0";
	const proposal = await f.stage(version);
	await expect(readFile(f.marker)).rejects.toMatchObject({ code: "ENOENT" });
	const result = await f.post(proposal);
	expect(result.status, await result.text()).toBe(200);
	expect(await f.value()).toBe(version);
	expect(await readFile(f.marker, "utf8")).toBe(version.repeat(2));
}, 20_000);

it("installs the selected collection member at the commit reviewed before the branch moved", async () => {
	const f = await remote();
	const { repository, commit } = await f.commit("1.0.0", false, "post");
	const source = { kind: "git", repository, branch: "main", plugin: "post" };
	const stage = async () => {
		const response = await f.post({ action: "stage", source });
		expect(response.status).toBe(200);
		const { review, lastChange } = await response.json();
		return { review, decision: { action: "install", stage: review.stage, revision: review.revision, lastChange } };
	};
	const first = await stage();
	expect(first.review).toMatchObject({
		source: { kind: "git", repository, commit, plugin: "post" },
		ref: { kind: "branch", name: "main" },
		entry: "plugins/post/plugin.ts",
	});
	expect(first.review.lockRevision).toMatch(/^[0-9a-f]{64}$/);
	await f.commit("2.0.0", false, "post");
	await expect(readFile(f.marker)).rejects.toMatchObject({ code: "ENOENT" });
	expect((await f.post(first.decision)).status).toBe(200);
	expect(await f.value()).toBe("1.0.0");
	const next = await stage();
	expect(next.review.source.commit).not.toBe(commit);
	expect(next.review.id).toBe(first.review.id);
	expect((await f.post(next.decision)).status).toBe(200);
	await f.restart();
	expect(await f.value()).toBe("2.0.0");
}, 20_000);

it("keeps a verified installation available if the separate package offer is damaged", async () => {
	const f = await remote();
	const installed = await f.stage("1.0.0");
	expect((await f.post(installed)).ok).toBe(true);
	const [item] = await f.modules();
	const root = join(f.packages, "accepted", item.id, installed.revision);
	const changed = join(root, "module.mjs");
	await writeFile(changed, "throw Error('Unexpected module')");
	const unavailable = {
		id: item.id,
		available: false,
		enabled: true,
		installed: true,
		buildError: expect.stringContaining("Stage it again"),
	};
	expect(await f.modules()).toMatchObject([unavailable]);
	const request = (action: string) =>
		f.request("/api/host-modules", { action, id: item.id, sourceRevision: "0".repeat(64) });
	expect((await request("update")).status).toBe(409);
	await f.restart();
	expect(await f.modules()).toMatchObject([unavailable]);
	expect(await f.value()).toBe("1.0.0");
	expect((await request("update")).status).toBe(409);
	expect((await f.post(await f.stage("1.0.1"))).ok).toBe(true);
	expect(await f.value()).toBe("1.0.1");
	await f.restart();
	expect(await f.value()).toBe("1.0.1");
	const [repaired] = await f.modules();
	await writeFile(join(f.packages, "..", `${item.id}-${repaired.revision}.mjs`), "unexpected");
	await expect(f.restart()).rejects.toThrow(/Installed module content changed/);
}, 20000);

it("evicts only the oldest of five pending package reviews and refuses a changed bundle", async () => {
	const f = await remote();
	const source = await f.commit("1.0.0");
	const stage = async () => {
		const response = await f.post({ action: "stage", source });
		expect(response.status).toBe(200);
		const { review, lastChange } = await response.json();
		return { action: "install", stage: review.stage, revision: review.revision, lastChange };
	};
	const oldest = await stage();
	const next = await stage();
	const third = await stage();
	const fourth = await stage();
	const latest = await stage();
	const pending = join(f.packages, "pending");
	expect((await readdir(pending)).sort()).toEqual([next.stage, third.stage, fourth.stage, latest.stage].sort());
	expect((await f.post(oldest)).status).toBe(409);
	await writeFile(join(pending, next.stage, "module.mjs"), "unexpected");
	expect((await f.post(next)).status).toBe(409);
	await expect(readFile(f.marker)).rejects.toMatchObject({ code: "ENOENT" });
	expect((await f.post(latest)).ok).toBe(true);
	expect(await f.value()).toBe("1.0.0");
});

it("keeps a disabled plugin disabled when an update is submitted", async () => {
	const f = await remote();
	expect((await f.post(await f.stage("1.0.0"))).status).toBe(200);
	const [item] = await f.modules();
	expect((await f.request("/api/host-modules", { action: "disable", id: item.id })).ok).toBe(true);
	const disabled = await f.post(await f.stage("2.0.0"));
	expect(disabled.status).toBe(409);
	expect(await disabled.text()).toContain("Enable the installed plugin");
	expect(await f.modules()).toMatchObject([{ id: item.id, installed: true, enabled: false, revision: item.revision }]);
});

it("rejects a missing Git commit without loading the plugin", async () => {
	const f = await remote();
	const source = await f.commit("1.0.0");
	const missing = await f.post({ action: "stage", source: { ...source, commit: "f".repeat(40) } });
	expect(missing.status).toBe(400);
	expect(await f.modules()).toEqual([]);
	await expect(readFile(f.marker)).rejects.toMatchObject({ code: "ENOENT" });
});
