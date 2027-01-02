import { spawnSync } from "node:child_process";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { defineExtension, wrapTool } from "@tome/agent";
import { fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@tome/ai";
import { DeviceWorkStatusSchema, readSchema } from "@tome/shared";
import { AgentContextState } from "../../../src/agent-context.js";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";
import * as installation from "../../installation/server/install.js";
import { DeviceWork } from "../server/device-work.js";

const endpoint = (channelId: string) => `/api/channels/${channelId}/device-work`;
const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
const grant = post({ action: "grant" });
const agentId = "agent-tome";

describe("Work on this device", () => {
	const { start, stop, currentCapabilities, directory } = useChatHost();

	it("only exposes the running install and live controls to the granted private chat", async () => {
		const host = await start({ disabledApps: ["notes"], backgroundHost: "service" });
		const { live, call } = host;
		await live.db.updateAgent(agentId, { instructions: "do-not-print-in-status", toolPolicy: "auto_approve" });
		const chat = await live.runtime.createChannel({ agentId });
		const other = await live.runtime.createChannel({ agentId });
		const url = endpoint(chat.id);
		const initial = await currentCapabilities(host, chat.id);
		expect(initial.tools).not.toContain("inspect_tome");
		expect(initial.prompt).toContain("This computer below the message box");
		expect((await call(url, grant)).status).toBe(200);
		const active = await currentCapabilities(host, chat.id);
		expect(active.tools).toEqual(expect.arrayContaining(["inspect_tome", "manage_plugin"]));
		expect(active.prompt).toContain("manage_plugin");
		expect(active.prompt).toContain("Apply the requested change directly");
		expect(active.prompt).toContain("workspace for live React controls");
		expect(active.prompt).toContain("Work on this device is on");
		expect((await currentCapabilities(host, other.id)).tools).not.toContain("manage_plugin");
		const managed = vi.spyOn(installation, "installedAt").mockReturnValue(true);
		const report = await toolTurn(host, chat.id, "inspect_tome", {});
		managed.mockRestore();
		expect(report.isError).toBe(false);
		expect(report.text).not.toContain(live.token);
		expect(report.text).not.toContain("do-not-print-in-status");
		const info = JSON.parse(report.text);
		expect(info.projectId).toBeNull();
		expect(info.workspaces).toEqual([]);
		expect(info.installation.kind).toBe("managed");
		expect(existsSync(join(info.installation.appRoot, "package.json"))).toBe(true);
		expect(existsSync(join(info.installation.sourceRoot, "apps/workspace/src/app-paths.ts"))).toBe(true);
		expect(existsSync(info.installation.api)).toBe(true);
		if (existsSync(join(info.installation.sourceRoot, ".git"))) {
			const head = spawnSync(
				"git",
				["-C", info.installation.sourceRoot, "rev-parse", "--verify", "--quiet", "HEAD"],
				{ encoding: "utf8" },
			);
			expect([0, 1]).toContain(head.status);
			expect(info.installation.checkoutRevision).toBe(head.status === 0 ? head.stdout.trim() : null);
		} else {
			expect(info.installation.checkoutRevision).toBeNull();
		}
		expect(info.settings.backgroundHost).toBe("service");
		expect(info.settings.model).toBe("studio");
		expect(info.settings.disabledServices).toContain("notes");
		expect(info.services).toContainEqual(expect.objectContaining({ name: "modules" }));
		expect(info.builtins).not.toContainEqual(expect.objectContaining({ name: "notes" }));
		expect(info.tools).toContain("inspect_tome");
		expect((await call(url, post({ action: "revoke" }))).ok).toBe(true);
		expect((await currentCapabilities(host, chat.id)).tools).not.toContain("manage_plugin");
	});

	it("starts without access if a saved permission is unreadable and accepts a fresh grant", async () => {
		const host = await start();
		const chat = await host.live.runtime.createChannel({ agentId });
		const url = endpoint(chat.id);
		expect((await host.call(url, grant)).ok).toBe(true);
		const file = join(host.live.db.dataDir, "device-work.json");
		const stored = JSON.parse(readFileSync(file, "utf8"));
		expect(stored).toEqual([
			{ channel: chat.id, conversation: chat.runtimeConversationId, agent: agentId, profile: agentId },
		]);
		expect(host.live.db.sensitiveInternalPaths()).toContain(file);
		await stop();
		writeFileSync(file, JSON.stringify([...stored, { channel: "broken" }]));
		const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
		const reopened = await start();
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("device-work.json"));
		warning.mockRestore();
		expect(await (await reopened.call(url)).json()).toEqual({ available: true, granted: false, changes: [] });
		expect((await currentCapabilities(reopened, chat.id)).tools).not.toContain("manage_plugin");
		expect((await reopened.call(url, grant)).status).toBe(200);
		expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(stored);
	});

	it("keeps the grant through a same-turn tool refresh and never transfers it to a fork or paired reply", async () => {
		const host = await start();
		const { live, call, faux } = host;
		const profile = expectPresent(await live.db.getAgent(agentId));
		await live.db.updateAgent(agentId, { enabledTools: profile.enabledTools.filter((name) => name !== "codemode") });
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		await call(endpoint(chat.id), grant);
		let offered: string[] = [];
		faux.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"save_tool",
						{ name: "twice", description: "Double a number", code: "return input*2", example: 2 },
						{ id: "author" },
					),
				],
				{ stopReason: "toolUse" },
			),
			(context) => {
				offered = getCurrentTools(context.messages).map((t) => t.name);
				return fauxAssistantMessage("Saved.");
			},
		]);
		await live.runtime.sendMessage(chat.id, { content: "Make a tool." });
		await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), { timeout: 8000 });
		expect(offered).toContain("custom_twice");
		expect(offered).toContain("manage_plugin");
		const fork = await live.runtime.forkChannel(chat.id);
		expect((await currentCapabilities(host, fork.id)).tools).not.toContain("manage_plugin");
		faux.setResponses([fauxAssistantMessage("Hello.")]);
		await live.runtime.sendMessage(chat.id, { content: "From phone" }, "device");
		expect(await (await call(endpoint(chat.id))).json()).toMatchObject({ granted: false });
	});

	it("honors the chat approval policy and revocation while a tool waits for permission", async () => {
		const host = await start();
		const { live, call } = host;
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "ask_always" });
		const url = endpoint(chat.id);
		await call(url, grant);
		const answer = toolTurn(host, chat.id, "manage_plugin", { action: "disable", plugin: "preview" });
		const approval = await vi.waitUntil(
			async () => (await live.db.approvals.list({ status: "pending", channelId: chat.id }))[0],
			{ timeout: 4000 },
		);
		expect(approval.toolName).toBe("manage_plugin");
		await call(url, post({ action: "revoke" }));
		expect((await call(url, grant)).status).toBe(409);
		await live.runtime.decideApproval(approval.id, "allow_once");
		expect((await answer).isError).toBe(true);
		expect(await (await call("/api/optional-apps")).json()).toContainEqual(
			expect.objectContaining({ name: "preview", active: true }),
		);
	});

	it("rejects a tool call if its session becomes read-only after approval", async () => {
		const restrict = wrapTool("manage_plugin", (tool) => ({
			...tool,
			async execute(args, api, context) {
				await api.updateState(AgentContextState, (state) => ({ ...state, readOnly: true }));
				return tool.execute(args, api, context);
			},
		}));
		const host = await start({ extensions: [defineExtension({ name: "restrict", wraps: [restrict] })] });
		const chat = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		expect((await host.call(url, grant)).ok).toBe(true);
		const result = await toolTurn(host, chat.id, "manage_plugin", { action: "disable", plugin: "preview" });
		expect(result).toMatchObject({ isError: true, text: expect.stringContaining("direct request") });
		expect(await (await host.call(url)).json()).toMatchObject({ granted: false, changes: [] });
	});

	it("holds changes during another chat's approval and drops its queue on revocation", async () => {
		const host = await start();
		const { live, call, faux } = host;
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const other = await live.runtime.createChannel({ agentId, approvalMode: "ask_always" });
		const url = endpoint(chat.id);
		await call(url, grant);
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path: "check.txt", content: "Review" })], {
				stopReason: "toolUse",
			}),
		]);
		await live.runtime.sendMessage(other.id, { content: "Wait for permission." });
		const approval = await vi.waitUntil(
			async () => (await live.db.approvals.list({ status: "pending", channelId: other.id }))[0],
			{ timeout: 4000 },
		);
		const poll = vi.spyOn(live.runtime, "readyForPluginChange", "get");
		const change = await toolTurn(host, chat.id, "manage_plugin", { action: "disable", plugin: "preview" });
		expect(change.isError, change.text).toBe(false);
		await vi.waitFor(() => expect(poll.mock.calls.length).toBeGreaterThan(1), { timeout: 4000 });
		poll.mockRestore();
		const pending = (await (await call(url)).json()).changes[0];
		expect(pending.state).toBe("queued");
		const conflict = await toolTurn(host, chat.id, "manage_plugin", { action: "enable", plugin: "preview" });
		expect(conflict).toMatchObject({ isError: true, text: expect.stringContaining("already pending") });
		expect((await call(url, grant)).ok).toBe(true);
		const cancel = post({ action: "cancel", id: pending.id });
		expect((await (await call(url, cancel)).json()).changes[0].state).toBe("cancelled");
		expect((await call(url, cancel)).status).toBe(409);
		const again = await toolTurn(host, chat.id, "manage_plugin", { action: "disable", plugin: "preview" });
		expect(JSON.parse(again.text)).toMatchObject({ state: "queued" });
		expect((await call(url, post({ action: "revoke" }))).ok).toBe(true);
		expect((await call(url, cancel)).status).toBe(403);
		faux.setResponses([fauxAssistantMessage("Finished.")]);
		await live.runtime.decideApproval(approval.id, "allow_once");
		await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(other.id)).toBe(false), {
			timeout: 4000,
		});
		await call(url, grant);
		expect((await (await call(url)).json()).changes).toEqual([]);
		expect(JSON.parse((await toolTurn(host, chat.id, "inspect_tome", {})).text).tools).toContain("preview_app");
	});

	it("accepts separate offers with the same filename but only one pending change per module", async () => {
		const offeredExtensions = ["calendar", "mail"].map((name) => {
			const folder = join(directory(), name);
			mkdirSync(folder);
			const path = join(folder, "index.mjs");
			writeFileSync(path, `export default { name: "${name}" }`);
			return path;
		});
		const { live, call, faux } = await start({ offeredExtensions });
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		await call(endpoint(chat.id), grant);
		const offers = async () => (await call("/api/host-modules")).json();
		const [first, second] = await offers();
		const requests = [first.id, first.id, second.id].map((plugin, index) =>
			fauxToolCall("manage_plugin", { action: "install", plugin }, { id: `install-${index}` }),
		);
		faux.setResponses([fauxAssistantMessage(requests, { stopReason: "toolUse" }), fauxAssistantMessage("Checked.")]);
		await live.runtime.sendMessage(chat.id, { content: "Install both plugins." });
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		const calls = expectPresent(await live.runtime.getChannelDetail(chat.id)).messages.flatMap(
			(m) => m.toolCalls ?? [],
		);
		expect(calls.filter((c) => c.isError)).toMatchObject([
			{ arguments: { plugin: first.id }, result: expect.stringContaining("already pending") },
		]);
		await expect.poll(offers).toMatchObject([{ installed: true }, { installed: true }]);
		const { changes } = readSchema(DeviceWorkStatusSchema, await (await call(endpoint(chat.id))).json());
		expect(changes.map((change) => change.plugin).sort()).toEqual(
			[first, second].map((offer) => `index.mjs · ${offer.id.slice(0, 8)}`).sort(),
		);
	});

	it("returns one live result for overlapping deliveries of the same management call", async () => {
		const duplicate = wrapTool("manage_plugin", (tool) => ({
			...tool,
			async execute(...args) {
				const [first, second] = await Promise.all([tool.execute(...args), tool.execute(...args)]);
				if (JSON.stringify(first) !== JSON.stringify(second)) throw new Error("Different change IDs");
				return first;
			},
		}));
		const host = await start({ extensions: [defineExtension({ name: "duplicate", wraps: [duplicate] })] });
		const chat = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		expect((await host.call(url, grant)).ok).toBe(true);
		const result = await toolTurn(host, chat.id, "manage_plugin", {
			action: "create",
			plugin: "report",
			source: 'export default {name:"report"}',
		});
		expect(result.isError, result.text).toBe(false);
		const change = JSON.parse(result.text);
		expect(change.state).toBe("applied");
		await expect
			.poll(async () => (await (await host.call(url)).json()).changes)
			.toMatchObject([{ id: change.id, state: "applied" }]);
	});

	it("keeps all 32 pending changes at capacity and frees a slot when one is cancelled", async () => {
		const host = await start();
		const { live, call, faux } = host;
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		await call(url, grant);
		const idle = vi.spyOn(live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
		const drafts = Array.from({ length: 32 }, (_, index) => {
			const plugin = `draft-${index}`;
			return fauxToolCall(
				"manage_plugin",
				{ action: "create", plugin, whenIdle: true, source: `export default {name:"${plugin}"}` },
				{ id: plugin },
			);
		});
		faux.setResponses([fauxAssistantMessage(drafts, { stopReason: "toolUse" }), fauxAssistantMessage("Checked.")]);
		await live.runtime.sendMessage(chat.id, { content: "Queue my plugins." });
		// This turn includes a durable write for each of the 32 changes.
		await expect.poll(() => live.runtime.isChannelRunning(chat.id), { timeout: 20_000 }).toBe(false);
		const changes = async () => readSchema(DeviceWorkStatusSchema, await (await call(url)).json()).changes;
		const full = await changes();
		expect(full).toHaveLength(32);
		expect(full.every((change) => change.state === "queued")).toBe(true);
		const next = () => toolTurn(host, chat.id, "manage_plugin", { action: "disable", plugin: "preview" });
		expect(await next()).toMatchObject({ isError: true, text: expect.stringContaining("finish or cancel") });
		expect(await changes()).toEqual(full);
		const { id } = expectPresent(full[1]);
		expect((await call(url, post({ action: "cancel", id }))).ok).toBe(true);
		const accepted = JSON.parse((await next()).text);
		expect(accepted).toMatchObject({ plugin: "preview", state: "queued" });
		expect(await changes()).toEqual([accepted, ...full.filter((change) => change.id !== id)]);
		await call(url, post({ action: "revoke" }));
		idle.mockRestore();
	});

	it("retries a failed idle check and honors cancellation during the retry", async () => {
		const host = await start();
		const { live, call } = host;
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		await call(url, grant);
		const idle = vi.spyOn(live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
		const disable = (plugin: string) => toolTurn(host, chat.id, "manage_plugin", { action: "disable", plugin });
		const { id } = JSON.parse((await disable("preview")).text);
		expect((await disable("notes")).isError).toBe(false);
		const check = live.runtime.getBusySets.bind(live.runtime);
		vi.spyOn(live.runtime, "getBusySets")
			.mockResolvedValueOnce({ busy: new Set([chat.id]), waiting: new Set() })
			.mockRejectedValueOnce(new Error("Temporary failure"))
			.mockImplementationOnce(async () => {
				await call(url, post({ action: "cancel", id }));
				return check();
			});
		using warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
		idle.mockRestore();
		await expect
			.poll(async () => (await (await call(url)).json()).changes)
			.toMatchObject([
				{ plugin: "notes", state: "applied" },
				{ plugin: "preview", state: "cancelled" },
			]);
		expect(warning).toHaveBeenCalledWith("Unable to check queued plugin changes.");
		expect(await (await call("/api/optional-apps")).json()).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "preview", active: true }),
				expect.objectContaining({ name: "notes", active: false }),
			]),
		);
	});

	it("leaves a change queued when a chat starts during the final permission check", async () => {
		const host = await start();
		const { live, call } = host;
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		await call(url, grant);
		using idle = vi.spyOn(live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
		const result = await toolTurn(host, chat.id, "manage_plugin", { action: "disable", plugin: "notes" });
		expect(result.isError).toBe(false);
		const allowed = DeviceWork.prototype.allowed;
		using check = vi.spyOn(DeviceWork.prototype, "allowed").mockImplementationOnce(async function (
			this: DeviceWork,
			...args
		) {
			const authorized = await allowed.call(this, ...args);
			idle.mockReturnValue(false);
			return authorized;
		});
		idle.mockReturnValue(true);
		await expect.poll(() => check.mock.settledResults[0]?.value).toBe(true);
		const state = async () => (await (await call(url)).json()).changes[0].state;
		expect(await state()).toBe("queued");
		idle.mockRestore();
		await expect.poll(state).toBe("applied");
	});

	it("queues a tool change from its own turn and checks the live state on the next turn", async () => {
		const host = await start();
		const { live, call } = host;
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		expect((await call(url, grant)).ok).toBe(true);
		const change = await toolTurn(host, chat.id, "manage_plugin", { action: "disable", plugin: "preview" });
		expect(JSON.parse(change.text)).toMatchObject({ state: "queued" });
		await vi.waitFor(
			async () => {
				const state = await (await call(url)).json();
				expect(state.changes[0]).toMatchObject({ state: "applied", plugin: "preview" });
			},
			{ timeout: 4500 },
		);
		const info = JSON.parse((await toolTurn(host, chat.id, "inspect_tome", {})).text);
		expect(info.tools).not.toContain("preview_app");
		expect(info.builtins).toContainEqual(expect.objectContaining({ name: "preview", enabled: false }));
		expect(info.settings.disabledServices).toContain("preview");
		expect(info.unavailable.preview_app).toBe("The preview service is off.");
		expect((await toolTurn(host, chat.id, "manage_plugin", { action: "enable", plugin: "preview" })).isError).toBe(
			false,
		);
		await vi.waitFor(async () => expect((await (await call(url)).json()).changes[0].state).toBe("applied"), {
			timeout: 5000,
		});
		expect(JSON.parse((await toolTurn(host, chat.id, "inspect_tome", {})).text).tools).toContain("preview_app");
		await stop();
		const reopened = await start();
		expect((await currentCapabilities(reopened, chat.id)).tools).toContain("manage_plugin");
		await reopened.call(url, post({ action: "revoke" }));
		await stop();
		const off = await start();
		expect((await currentCapabilities(off, chat.id)).tools).not.toContain("manage_plugin");
		const owner = expectPresent(await off.live.db.getAgent(agentId));
		expect(await off.live.runtime.availableTools(owner, false, true)).toContain("preview_app");
	});

	it("installs, updates and rolls back directly with one device grant, including after restart", async () => {
		const host = await start();
		const { live, call } = host;
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		const marker = join(directory(), "loaded");
		const source = (
			version: string,
			fail = false,
			workspace = `export default () => ({Home: () => "${version}"})`,
		) => `
		    import {writeFileSync} from "node:fs";
		    const version:string = ${JSON.stringify(version)};
		    writeFileSync(${JSON.stringify(marker)},version);
		    export default {
		      name:"daily",apiVersion:1,version,
		      agent:{name:"daily",workspace:{apiVersion:1,source:${JSON.stringify(workspace)}}},
		      start(){ ${fail ? 'throw new Error("bad start");' : ""}
		        return {handle({res}) {res.end(version);return true;}};
		      }
		    };`;
		const manage = async (args: Record<string, string>) => {
			const result = await toolTurn(host, chat.id, "manage_plugin", args);
			const status = JSON.parse(result.text);
			expect(result.isError, result.text).toBe(status.state === "failed");
			return status;
		};
		const settle = async (
			{ id, state, revision }: { id: string; state: string; revision: string },
			expected = "applied",
		) => {
			expect(state).toBe(expected);
			expect(revision).toMatch(/^[a-f0-9]{64}$/);
			await vi.waitFor(
				async () => expect((await (await call(url)).json()).changes[0]).toMatchObject({ state: expected, id }),
				{ timeout: 4500 },
			);
		};
		const route = "/api/extensions/daily";
		const views = async () => (await (await call("/api/extension-views")).json()).workspaces;
		const version = (n: number) => [
			{ name: "daily", apiVersion: 1, source: `export default () => ({Home: () => "${n}"})` },
		];
		await call(url, grant);
		expect(await manage({ plugin: "daily", action: "validate", source: source("1") })).toMatchObject({
			state: "validated",
		});
		expect(existsSync(marker)).toBe(false);
		expect((await call(route)).status).toBe(404);
		const proposal = await manage({ plugin: "daily", action: "create", source: source("1") });
		await settle(proposal);
		expect(existsSync(marker)).toBe(true);
		expect(await (await call(route)).text()).toBe("1");
		expect(await views()).toEqual(version(1));
		const [item] = await (await call("/api/host-modules")).json();
		expect(item).toMatchObject({ enabled: true, version: "1" });
		const plugin = item.id;
		const report = JSON.parse((await toolTurn(host, chat.id, "inspect_tome", {})).text);
		expect(report.extensions).toContain("daily");
		expect(report.workspaces).toEqual([{ name: "daily", apiVersion: 1, workspaceCheck: { state: "pending" } }]);
		expect(report.modules[0].revision).toBe(proposal.revision);
		const second = await manage({ plugin, action: "update", source: source("2") });
		await settle(second);
		expect(await (await call(route)).text()).toBe("2");
		expect(await views()).toEqual(version(2));
		await settle(await manage({ plugin, action: "update", source: source("3", true) }), "failed");
		for (const invalid of [
			"export default (",
			"export const label = 1",
			"import './missing.js'; export default () => ({})",
		]) {
			await settle(await manage({ plugin, action: "update", source: source("4", false, invalid) }), "failed");
			expect(await views()).toEqual(version(2));
		}
		expect(await (await call(route)).text()).toBe("2");
		const read = await toolTurn(host, chat.id, "inspect_tome", { plugin });
		expect(read.isError, read.text).toBe(false);
		const installed = JSON.parse(read.text);
		expect(installed.text).toContain('version = "2"');
		expect(installed.revision).toBe(second.revision);
		await manage({ plugin, action: "rollback" });
		await vi.waitFor(async () => expect(await (await call(route)).text()).toBe("1"), { timeout: 4000 });
		expect(await views()).toEqual(version(1));
		await stop();
		const reopened = await start();
		expect(await (await reopened.call(route)).text()).toBe("1");
		expect((await (await reopened.call("/api/extension-views")).json()).workspaces).toEqual(version(1));
		expect((await (await reopened.call(url)).json()).granted).toBe(true);
		for (const action of ["disable", "enable", "remove"]) {
			const result = await toolTurn(reopened, chat.id, "manage_plugin", { plugin, action });
			expect(JSON.parse(result.text)).toMatchObject({ action, state: "applied" });
			await vi.waitFor(
				async () =>
					expect((await (await reopened.call(url)).json()).changes[0]).toMatchObject({ action, state: "applied" }),
				{ timeout: 4000 },
			);
			expect((await reopened.call(route)).status).toBe(action === "enable" ? 200 : 404);
			expect((await (await reopened.call("/api/extension-views")).json()).workspaces).toEqual(
				action === "enable" ? version(1) : undefined,
			);
		}
		const [removed] = await (await reopened.call("/api/host-modules")).json();
		expect(removed).toMatchObject({ installed: false, enabled: false });
		const idle = vi.spyOn(reopened.live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
		const replacement = await toolTurn(reopened, chat.id, "manage_plugin", {
			action: "create",
			plugin: "daily",
			whenIdle: true,
			source: source("4"),
		});
		expect(JSON.parse(replacement.text)).toMatchObject({ state: "queued" });
		const reinstall = await toolTurn(reopened, chat.id, "manage_plugin", { action: "install", plugin });
		idle.mockRestore();
		expect(reinstall).toMatchObject({ isError: true, text: expect.stringContaining("already pending") });
		await vi.waitFor(async () => expect(await (await reopened.call(route)).text()).toBe("4"), { timeout: 4000 });
	});

	it("keeps session access but never replays a queued install after restarting the host", async () => {
		const host = await start();
		const chat = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		await host.call(url, grant);
		const idle = vi.spyOn(host.live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
		const queued = await toolTurn(host, chat.id, "manage_plugin", {
			action: "create",
			plugin: "unapplied",
			whenIdle: true,
			source: 'export default {name:"unapplied"}',
		});
		expect(JSON.parse(queued.text)).toMatchObject({ state: "queued" });
		await stop();
		idle.mockRestore();
		const next = await start();
		expect(await (await next.call(url)).json()).toEqual({ available: true, granted: true, changes: [] });
		const report = await toolTurn(next, chat.id, "inspect_tome", {});
		expect(JSON.parse(report.text).modules).toEqual([]);
		expect(existsSync(join(directory(), "modules", "authored", "unapplied.mjs"))).toBe(false);
	});

	it("rejects invalid drafts and a changed offer before activation", async () => {
		const file = join(directory(), "helper.mjs");
		const active = join(directory(), "activated");
		writeFileSync(file, 'export default { name:"greeting" }');
		const host = await start({ offeredExtensions: [file] });
		const chat = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		const { call } = host;
		await call(url, grant);
		const invalidName = await toolTurn(host, chat.id, "manage_plugin", {
			action: "validate",
			plugin: "Bad Name",
			source: 'export default { name: "demo" };',
		});
		expect(invalidName.isError).toBe(true);
		const invalid = await toolTurn(host, chat.id, "manage_plugin", {
			action: "create",
			plugin: "demo",
			source: 'import z from "./secret.json"; export default z',
		});
		expect(invalid.isError).toBe(true);
		const [offer] = await (await call("/api/host-modules")).json();
		expect((await toolTurn(host, chat.id, "inspect_tome", { plugin: offer.id })).isError).toBe(true);
		const ask = async () =>
			JSON.parse((await toolTurn(host, chat.id, "manage_plugin", { action: "install", plugin: offer.id })).text);
		const idle = vi.spyOn(host.live.runtime, "readyForPluginChange", "get").mockReturnValue(false);
		const pending = await ask();
		expect(pending.state).toBe("queued");
		writeFileSync(
			file,
			`import {writeFileSync} from "node:fs";writeFileSync(${JSON.stringify(active)},"");export default {name:"other"}`,
		);
		idle.mockRestore();
		await vi.waitFor(async () => expect((await (await call(url)).json()).changes[0].state).toBe("failed"), {
			timeout: 4000,
		});
		expect(existsSync(active)).toBe(false);
		expect((await (await call("/api/host-modules")).json())[0].installed).toBe(false);
	});

	it.each(["queued", "applied"])(
		"revokes private access through invitations and inherited sharing when a plugin change is %s",
		async (state) => {
			const host = await start({ devMode: true, phone: { origin: "https://host.example", port: 0, sharing: true } });
			const { call, live } = host;
			const origin = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
			const other = await live.runtime.createChannel({ agentId });
			const link = `/api/channels/${origin.id}/sharing`;
			await call(endpoint(origin.id), grant);
			await call(endpoint(other.id), grant);
			const idle =
				state === "queued"
					? vi.spyOn(live.runtime, "readyForPluginChange", "get").mockReturnValue(false)
					: undefined;
			const change = await toolTurn(host, origin.id, "manage_plugin", {
				action: "create",
				plugin: "desk",
				whenIdle: state === "queued",
				source: 'export default {name:"desk"}',
			});
			expect(JSON.parse(change.text)).toMatchObject({ state });
			await expect.poll(async () => (await (await call(endpoint(origin.id))).json()).changes[0].state).toBe(state);
			const invitation = await call(link, post({ name: "Guest", role: "viewer" }));
			expect(invitation.status).toBe(201);
			const id = new URL((await invitation.json()).url).pathname.split("/").at(-1);
			const rule = (role: string) =>
				call(`${link}/access`, {
					method: "PUT",
					body: JSON.stringify({ scope: "workspace", members: [id], group: "", role }),
				});
			expect((await rule("viewer")).ok).toBe(true);
			idle?.mockRestore();
			expect((await rule("remove")).ok).toBe(true);
			expect((await call(`${link}/members/${id}`, { method: "DELETE" })).ok).toBe(true);
			for (const channel of [origin, other]) {
				expect(await (await call(endpoint(channel.id))).json()).toMatchObject({
					available: true,
					granted: false,
					changes: [],
				});
			}
			expect(
				(await (await call("/api/host-modules")).json()).some((item: { name: string }) => item.name === "desk.mjs"),
			).toBe(state === "applied");
		},
	);

	it("keeps the failed install in device history after a successful retry in a later turn", async () => {
		const host = await start();
		const { live, call } = host;
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const url = endpoint(chat.id);
		await call(url, grant);
		for (const [name, state] of [
			["wrong", "failed"],
			["paper", "applied"],
		] as const) {
			const proposal = await toolTurn(host, chat.id, "manage_plugin", {
				action: "create",
				plugin: "paper",
				source: `export default {name:"${name}"}`,
			});
			expect(proposal.isError, proposal.text).toBe(state === "failed");
			const result = JSON.parse(proposal.text);
			expect(result.state).toBe(state);
			expect((await (await call(url)).json()).changes[0]).toEqual(result);
		}
		expect((await (await call(url)).json()).changes).toMatchObject([
			{ state: "applied" },
			{ state: "failed", reason: "rejected" },
		]);
	});

	it("cannot use device work to override a profile without local commands", async () => {
		const host = await start();
		const { live, call } = host;
		const chat = await live.runtime.createChannel({ agentId });
		const url = endpoint(chat.id);
		await call(url, grant);
		await live.db.updateAgent(agentId, { enabledTools: ["read"] });
		expect((await currentCapabilities(host, chat.id)).tools).not.toContain("manage_plugin");
		expect((await call(url, grant)).status).toBe(403);
		await live.db.updateAgent(agentId, { enabledTools: ["read", "bash"] });
		expect((await (await call(url)).json()).granted).toBe(false);
	});

	it("requires both the profile and project to allow commands and removes the grant with its chat", async () => {
		const host = await start();
		const {
			live: { db, runtime },
			call,
		} = host;
		const writer = await db.createProject({ name: "Writer", projectMachine: "", enabledTools: ["read", "bash"] });
		const reader = await db.createProfile({ name: "Reader", enabledTools: ["read"] });
		const restricted = await runtime.createChannel({ agentId: writer.id, profileId: reader.id });
		const local = await runtime.createChannel({ agentId: writer.id, profileId: agentId });
		expect((await call(endpoint(restricted.id), grant)).status).toBe(403);
		expect((await call(endpoint(local.id), grant)).status).toBe(200);
		const info = await toolTurn(host, local.id, "inspect_tome", {});
		expect(JSON.parse(info.text).projectId).toBe(writer.id);
		await db.updateAgent(writer.id, { enabledTools: ["read"] });
		expect((await (await call(endpoint(local.id))).json()).granted).toBe(false);
		await db.updateAgent(writer.id, { enabledTools: ["read", "bash"] });
		expect((await call(endpoint(local.id), grant)).status).toBe(200);
		expect((await call(`/api/channels/${local.id}`, { method: "DELETE" })).ok).toBe(true);
		expect(existsSync(join(directory(), "device-work.json"))).toBe(false);
	});

	it("does not advertise a device grant when command tools are disabled on the host", async () => {
		const host = await start({ disabledExtensions: ["shell"] });
		const chat = await host.live.runtime.createChannel({ agentId });
		const url = endpoint(chat.id);
		const status = await (await host.call(url)).json();
		expect(status).toEqual({ available: false, granted: false, changes: [] });
		expect((await host.call(url, grant)).status).toBe(403);
		expect(await (await host.call(url, post({ action: "revoke" }))).json()).toEqual(status);
		const { prompt, tools } = await currentCapabilities(host, chat.id);
		expect(tools).not.toContain("manage_plugin");
		expect(prompt).not.toContain("grant Work on this device");
	});

	it("rejects grants for read-only chats, helpers and automated work", async () => {
		const { live, call } = await start();
		for (const input of [
			{ readOnly: true },
			{ allowedTools: [] },
			{ startedBy: "subagent" as const },
			{ startedBy: "a2a" as const },
		]) {
			const chat = await live.runtime.createChannel({ agentId, ...input });
			expect((await call(endpoint(chat.id), grant)).status).toBe(403);
		}
		const local = await live.runtime.createChannel({ agentId });
		await live.db.updateAgent(agentId, { paused: true });
		expect((await call(endpoint(local.id), grant)).status).toBe(403);
		await stop();
		const disabled = await start({ disabledApps: ["modules"] });
		const url = endpoint(local.id);
		expect(await (await disabled.call(url)).json()).toMatchObject({ available: false });
		expect((await disabled.call(url, grant)).status).toBe(403);
	});
});
