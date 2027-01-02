import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	DeviceWorkStatusSchema,
	HostModuleSchema,
	hostModuleLabel,
	PluginProgressSchema,
	type PluginRequest,
	readSchema,
} from "@tome/shared";
import { Type } from "typebox";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { expect, it, onTestFinished, vi } from "vitest";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { HostModules } from "../../../src/extensions/host-modules.js";
import { applyChange, prepareChange } from "../server/plugin-change.js";
import { useChatHost } from "../../../test/support/chat-host.js";
import { packageRepository } from "./package-repository.js";
import { toolTurn } from "../../../test/support/tool-turn.js";

const { start, directory } = useChatHost();
const source = 'export default { name: "daily" }';

it("keeps the full module IDs when matching filenames also share an ID prefix", () => {
	const offers = ["a", "b"].map((digit) => ({
		id: `cab005e0${digit.repeat(56)}`,
		name: "index.mjs",
		installed: false,
		available: true,
		enabled: false,
		update: false,
	}));
	for (const item of offers) expect(hostModuleLabel(item, offers)).toBe(`index.mjs · ${item.id}`);
});

async function manager(offeredExtensions: string[] = []) {
	const host = await start({ offeredExtensions });
	const chat = await host.live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const url = `/api/channels/${chat.id}/device-work`;
	const grant = await host.call(url, { method: "POST", body: JSON.stringify({ action: "grant" }) });
	expect(grant.ok).toBe(true);
	const changes = async () => readSchema(DeviceWorkStatusSchema, await (await host.call(url)).json()).changes;
	const modules = async () =>
		readSchema(Type.Array(HostModuleSchema), await (await host.call("/api/host-modules")).json());
	const send = (request: PluginRequest) => toolTurn(host, chat.id, "manage_plugin", request);
	async function reject(request: PluginRequest, reason: RegExp) {
		const reply = await send(request);
		expect(reply.isError, reply.text).toBe(true);
		expect(reply.text).toMatch(reason);
	}
	async function apply(request: PluginRequest, state: "applied" | "failed" = "applied") {
		const reply = await send(request);
		const change = readSchema(PluginProgressSchema, JSON.parse(reply.text));
		const expected = change.moduleId ? state : "queued";
		expect(change.state).toBe(expected);
		expect(reply.isError).toBe(expected === "failed");
		await expect.poll(async () => (await changes())[0]).toMatchObject({ id: change.id, state });
		return change;
	}
	return { changes, modules, reject, apply, runtime: host.live.runtime };
}

it("rejects incomplete or invalid drafts before queuing a change or creating an offer", async () => {
	const { reject, changes, modules } = await manager();
	const plugin = "daily";
	await reject({ action: "validate", plugin }, /Supply TypeScript source/);
	await reject({ action: "create", plugin }, /Supply the plugin source/);
	await reject(
		{ action: "validate", plugin, source: 'export const daily = { name: "daily" }' },
		/default plugin object/,
	);
	const members = Array.from({ length: 2000 }, (_, index) => `n${index}`);
	const large = `export enum ${"Count".repeat(40)} { ${members.join(",")} } ${source}`;
	await reject({ action: "validate", plugin, source: large }, /512 KiB/);
	await reject({ action: "disable", plugin: "preview", source }, /Only create and update/);
	await reject({ action: "remove", plugin: "preview" }, /built-in/);
	await reject({ action: "install", plugin }, /module id/);
	expect(await changes()).toEqual([]);
	expect(await modules()).toEqual([]);
});

it("protects a local offer from duplicate drafts and changes that require another installation state", async () => {
	const file = join(directory(), "daily.mjs");
	const { modules, apply, reject, changes } = await manager([file]);
	const { id: plugin } = expectPresent((await modules())[0]);
	await reject({ action: "install", plugin }, /offered plugin is unavailable/);
	writeFileSync(file, source);
	await reject({ action: "create", plugin: "daily", source }, /already exists/);
	await reject({ action: "enable", plugin }, /Install this plugin first/);
	await reject({ action: "update", plugin }, /update an enabled plugin/);
	const installed = await apply({ action: "install", plugin });
	await reject({ action: "install", plugin }, /Install new plugins/);
	await reject({ action: "update", plugin, source }, /Only chat-created plugins/);
	await reject({ action: "rollback", plugin }, /No earlier revision/);
	await apply({ action: "disable", plugin });
	await reject({ action: "update", plugin }, /update an enabled plugin/);
	expect(await modules()).toMatchObject([{ enabled: false, installed: true, revision: installed.revision }]);
	expect(readFileSync(file, "utf8")).toBe(source);
	expect(await changes()).toHaveLength(2);
});

it("rejects a change when the runtime accepts it but leaves the wrong revision or state selected", async () => {
	const { apply, reject, changes, modules, runtime } = await manager();
	using publish = vi.spyOn(runtime, "changeModules").mockResolvedValueOnce(undefined);
	const create = { action: "create", plugin: "daily", source } satisfies PluginRequest;
	await apply(create, "failed");
	expect(await changes()).toMatchObject([{ reason: "rejected" }]);
	expect(await modules()).toMatchObject([{ installed: false, enabled: false }]);
	expect(runtime.extensionNames).not.toContain("daily");
	const retry = await apply(create);
	expect(await modules()).toMatchObject([{ installed: true, enabled: true, revision: retry.revision }]);
	expect(runtime.extensionNames).toContain("daily");
	await reject(create, /already exists/);
	expect(await changes()).toHaveLength(2);

	const { id: plugin } = expectPresent((await modules())[0]);
	const requests: PluginRequest[] = [
		{ action: "update", plugin, source: 'export default { name: "daily", documentation: "Updated" }' },
		{ action: "disable", plugin },
		{ action: "remove", plugin },
	];
	for (const request of requests) {
		publish.mockResolvedValueOnce(undefined);
		await apply(request, "failed");
		expect(await modules()).toMatchObject([{ installed: true, enabled: true, revision: retry.revision }]);
	}
});

async function pluginHost() {
	const ready = Promise.withResolvers<AppContext>();
	await start({
		appExtensions: [
			{
				name: "test-host",
				start(context) {
					ready.resolve(context);
					return {};
				},
			},
		],
	});
	const modules = new HostModules(directory(), {});
	onTestFinished(() => modules.close());
	return { context: await ready.promise, modules };
}

it("rejects confirmation of an already reviewed package after shutdown", async () => {
	const { modules, context } = await pluginHost();
	const { source, marker } = await packageRepository(directory());
	const staged = await modules.preparePackage(await source("1.0.0"), new AbortController().signal);
	try {
		await modules.close();
		await expect(modules.applyPackage(context, staged, vi.fn())).rejects.toThrow(/unavailable/);
		expect(existsSync(marker)).toBe(false);
		expect(await modules.list()).toEqual([]);
	} finally {
		staged.discard();
	}
}, 15000);

it("refuses to confirm a discarded draft or a switch that left the feature active", async () => {
	const { modules, context } = await pluginHost();
	const feature = { name: "preview", title: "Live preview", enabled: true, active: true };
	const draft = await prepareChange("draft", { action: "create", plugin: "daily", source }, modules, []);
	const off = await prepareChange("switch", { action: "disable", plugin: "preview" }, modules, [feature]);
	if ("state" in draft || "state" in off) throw new Error("Expected two pending changes.");

	const apply = (change: typeof draft) =>
		applyChange(
			change,
			context,
			modules,
			async () => {},
			() => {},
		);
	delete draft.source;
	await expect(apply(draft)).rejects.toThrow(/Missing compiled plugin source/);
	expect(await modules.list()).toEqual([]);
	await expect(apply(off)).rejects.toThrow(/verify the live feature/);
});
