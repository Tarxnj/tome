import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";
import { HostModules } from "../../../src/extensions/host-modules.js";
import { ModuleStore } from "../../../src/extensions/module-store.js";
import { PackageInstalls } from "../../../src/extensions/package-installs.js";
import { packageRepository } from "./package-repository.js";
import { DeviceWorkStatusSchema, PluginProgressSchema, readSchema, toolDetailSummary } from "@tome/shared";

const { start, directory } = useChatHost();
async function setup() {
	const h = await start();
	const { live, call } = h;
	const agent = expectPresent(await live.db.getAgent("agent-tome"));
	mkdirSync(agent.workspaceDir, { recursive: true });
	const { source, marker } = await packageRepository(agent.workspaceDir);
	const plugin = { ...(await source("2.0.0", false, "post", "1.0.0")), plugin: "post" };
	const chat = await live.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const url = `/api/channels/${chat.id}/device-work`;
	const request = (body: object) => call(url, { method: "POST", body: JSON.stringify(body) });
	expect((await request({ action: "grant" })).ok).toBe(true);
	const changes = async () => readSchema(DeviceWorkStatusSchema, await (await call(url)).json()).changes;
	const send = (args: Parameters<typeof toolTurn>[3]) => toolTurn(h, chat.id, "manage_plugin", args);
	const submitApproved = async () => {
		// Approval stages two pinned packages through real Git and npm processes.
		const pending = toolTurn(h, chat.id, "manage_plugin", { action: "install", plugin }, 75_000);
		const sign = await vi.waitUntil(
			async () => (await live.db.approvals.list({ status: "pending", channelId: chat.id }))[0],
			{ timeout: 3000 },
		);
		expect(sign.reason).toContain(plugin.commit);
		expect(sign.reason).toMatch(/required plugins/i);
		expect(existsSync(marker)).toBe(false);
		await live.runtime.decideApproval(sign.id, "allow_once");
		return pending;
	};
	const approve = async () => {
		const result = await submitApproved();
		expect(result.isError, result.text).toBe(false);
		return readSchema(PluginProgressSchema, JSON.parse(result.text));
	};
	const folder = join(directory(), "modules", "packages", "pending");
	const prepared = () => (existsSync(folder) ? readdirSync(folder) : []);
	return { approve, submitApproved, marker, call, live, changes, request, prepared, send, plugin, chat, source };
}

it("rejects unsupported sources and commands before asking for confirmation", async () => {
	const { live, send, plugin, chat, marker } = await setup();
	for (const [args, reason] of [
		[{ action: "disable", plugin }, /install/i],
		[{ action: "install", plugin, source: "extra" }, /install/i],
		[
			{
				action: "install",
				plugin: { kind: "npm", name: "custom", version: "1.0.0", registry: "https://example.org" },
			},
			/registry/i,
		],
		[{ action: "install", plugin: { ...plugin, repository: "https://example.org/example/tool" } }, /https/i],
		[{ action: "install", plugin: { ...plugin, repository: directory() } }, /internal|outside/i],
	] as const) {
		const result = await send(args);
		expect(result.text).toMatch(reason);
	}
	expect(await live.db.approvals.list({ channelId: chat.id })).toHaveLength(0);
	expect(existsSync(marker)).toBe(false);
}, 20000);

it.each([
	[{ kind: "npm", name: "@examples/calendar", version: "1.7.0" }, "@examples/calendar@1.7.0"],
	[
		{ kind: "git", repository: "https://github.com/example/calendar", commit: "a".repeat(40) },
		"https://github.com/example/calendar",
	],
] as const)("asks once and leaves a declined package unstaged for %j", async (plugin, label) => {
	const { live, send, chat, prepared } = await setup();
	const args = { action: "install", plugin };
	expect(toolDetailSummary("manage_plugin", args)).toBe(plugin.kind === "git" ? "calendar@aaaaaaaa" : label);
	const pending = send(args);
	const sign = await vi.waitUntil(
		async () => (await live.db.approvals.list({ status: "pending", channelId: chat.id }))[0],
		{ timeout: 4000 },
	);
	expect(sign.reason).toContain(label);
	await live.runtime.decideApproval(sign.id, "deny");
	expect((await pending).text).toMatch(/declined/i);
	expect(prepared()).toEqual([]);
});

it("cancels in-progress staging when the host shuts down", async () => {
	const data = directory();
	const { source } = await packageRepository(data);
	const modules = new HostModules(data, {});
	const staging = modules.preparePackage(await source("1.0.0"), new AbortController().signal);
	const closing = modules.close();
	await expect(staging).rejects.toThrow(/abort|closed/i);
	await closing;
	const folder = join(data, "modules", "packages", "pending");
	expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([]);
}, 15000);

it("removes every stage if building the selection snapshot or reading a review fails", async () => {
	const data = directory();
	const store = new ModuleStore(data);
	const installs = new PackageInstalls(store, new Map());
	const { source } = await packageRepository(data);
	const selected = { ...(await source("2.0.0", false, "post", "1.0.0")), plugin: "post" };
	const prepare = () => installs.prepare(selected, new AbortController().signal);
	const pending = () => readdirSync(join(data, "modules", "packages", "pending"));
	using _fail = vi.spyOn(store, "read").mockImplementationOnce(() => {
		throw new Error("Snapshot unavailable");
	});
	await expect(prepare()).rejects.toThrow("Snapshot unavailable");
	expect(pending()).toEqual([]);
	const plan = await prepare();
	expect(pending()).toHaveLength(2);
	store.packages.discard(expectPresent(plan.reviews[0]).stage);
	expect(() => installs.review(plan)).toThrow();
	expect(pending()).toEqual([]);
}, 60_000);

it("queues the approved Git package and its pinned prerequisites together, then publishes both while idle", async () => {
	const { live, approve, changes, call, marker, prepared } = await setup();
	using idle = vi.spyOn(live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
	const queued = await approve();
	expect(queued).toMatchObject({
		action: "install",
		state: "queued",
		plugin: "test-post",
		required: [{ name: "calendar", version: "1.0.0" }],
	});
	expect(existsSync(marker)).toBe(false);
	expect(prepared()).toHaveLength(2);
	idle.mockRestore();
	await expect.poll(async () => (await changes())[0]?.state, { timeout: 8000 }).toBe("applied");
	expect(prepared()).toEqual([]);
	expect(await (await call("/api/extensions/test-post")).text()).toBe("2.0.0");
	expect(await (await call("/api/extensions/calendar")).text()).toBe("1.0.0");
}, 45_000);

it("keeps the first pending plan when the same package is requested again", async () => {
	const { live, approve, submitApproved, changes, prepared, marker } = await setup();
	using _idle = vi.spyOn(live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
	const first = await approve();
	expect(await submitApproved()).toMatchObject({ isError: true, text: expect.stringMatching(/already pending/) });
	expect(await changes()).toEqual([first]);
	expect(prepared()).toHaveLength(2);
	expect(existsSync(marker)).toBe(false);
}, 75_000);

it("keeps a newer selection from Settings when the agent's older approval reaches the queue", async () => {
	const { live, approve, changes, prepared, call, source } = await setup();
	using idle = vi.spyOn(live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
	await approve();
	const next = await source("3.0.0", false, "post", "1.0.1");
	const post = (body: object) => call("/api/plugin-packages", { method: "POST", body: JSON.stringify(body) });
	const { review, group, lastChange } = await (
		await post({ action: "stage", source: { ...next, plugin: "post" } })
	).json();
	const response = await post({
		action: "install",
		stage: review.stage,
		revision: review.revision,
		group,
		lastChange,
	});
	expect(response.ok, await response.text()).toBe(true);
	idle.mockRestore();
	await expect
		.poll(async () => (await changes())[0], { timeout: 8000 })
		.toMatchObject({ state: "failed", reason: "changed" });
	expect(prepared()).toEqual([]);
	expect(await (await call("/api/extensions/test-post")).text()).toBe("3.0.0");
	expect(await (await call("/api/extensions/calendar")).text()).toBe("1.0.1");
}, 75_000);

it("discards staged dependencies on cancellation or loss of the device permission", async () => {
	const { live, request, approve, marker, prepared } = await setup();
	using _idle = vi.spyOn(live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
	const queued = await approve();
	expect((await request({ action: "cancel", id: queued.id })).ok).toBe(true);
	expect(prepared()).toEqual([]);
	await approve();
	expect((await request({ action: "revoke" })).ok).toBe(true);
	expect(prepared()).toEqual([]);
	expect(existsSync(marker)).toBe(false);
}, 30_000);
