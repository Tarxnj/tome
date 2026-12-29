import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it, expect, vi, onTestFinished } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { type ManagedPolicyInfo, type UserSettings, readShortcutFile } from "@tome/shared";
import { startServer, waitFor, cleanups } from "../../../test/host/fixtures/test-server.js";
import { WorkspacePolicy } from "../server/managed-policy.js";
import { resolveShortcuts } from "../shortcuts.js";

async function config() {
	const dir = await mkdtemp(join(tmpdir(), "tome-managed-"));
	cleanups.push(() => rm(dir, { recursive: true, force: true }));
	const policy = join(dir, "policy.json");
	const installation = join(dir, "shortcuts.json");
	const replace = (scopes: unknown) => writeFile(policy, JSON.stringify({ version: 1, label: "Studio", scopes }));
	await replace({});
	await writeFile(installation, JSON.stringify({ version: 1, bindings: { home: "Alt+B" } }));
	vi.stubEnv("TOME_POLICY_FILE", policy);
	vi.stubEnv("TOME_SHORTCUTS_FILE", installation);
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
	return { policy, installation, replace };
}
it("requires both policy paths to be absolute and never writes policy through settings", async () => {
	expect(() => new WorkspacePolicy("policy.json")).toThrow(/absolute/);
	expect(() => new WorkspacePolicy(undefined, "keyboard.json")).toThrow(/absolute/);
	const { api, server } = await startServer();
	const before = await server.db.getSettings();
	const edit = { method: "PATCH", body: JSON.stringify({ userName: "New name" }) };
	expect((await api("/api/managed-policy", edit)).status).toBe(405);
	await server.db.sqlite.exec(
		"CREATE TRIGGER reject_settings BEFORE UPDATE ON tome_app_settings BEGIN SELECT RAISE(ABORT,'Unavailable'); END",
	);
	expect((await api("/api/settings", edit)).status).toBe(500);
	expect(await server.db.getSettings()).toEqual(before);
	await server.db.sqlite.exec("DROP TRIGGER reject_settings");
	expect((await api("/api/settings", edit)).status).toBe(200);
	expect((await server.db.getSettings()).userName).toBe("New name");
});
it("applies shared defaults and locks to separate hosts and restores their own values after unlocking", async () => {
	const { policy, replace } = await config();
	const a = await startServer();
	const b = await startServer();
	await a.server.db.updateSettings({ theme: "dark", userName: "Jo" });
	const reload = async (host: typeof a) =>
		(await host.api<ManagedPolicyInfo>("/api/managed-policy/reload", { method: "POST" })).data;
	const settings = async (host: typeof a) => (await host.api<UserSettings>("/api/settings")).data;
	await replace({
		workspace: { defaults: { theme: "light" }, locks: { askFirst: true } },
		shortcuts: { locks: { palette: "Alt+G" } },
	});
	const info = await reload(a);
	expect(info.label).toEqual("Studio");
	expect(info.workspace.theme?.source).toEqual("personal");
	expect(info.shortcuts.installation.home).toEqual("Alt+B");
	expect((await settings(a)).theme).toBe("dark");
	await waitFor(async () => ((await settings(b)).theme === "light" ? true : undefined));
	expect((await settings(b)).askFirst).toBe(true);
	const rejected = await a.api("/api/settings", {
		method: "PATCH",
		body: JSON.stringify({ userName: "Joe", askFirst: false }),
	});
	expect(rejected.status).toBe(403);
	expect((await settings(a)).userName).toBe("Jo");
	await a.server.db.updateSettings({ askFirst: true });
	await writeFile(policy, "{");
	expect((await reload(a)).status).toEqual("stale");
	expect((await settings(a)).askFirst).toBe(true);
	await replace({ shortcuts: { locks: { home: "Mod+L" } } });
	expect((await reload(a)).status).toEqual("stale");
	await replace({});
	expect((await reload(a)).status).toEqual("current");
	expect((await settings(a)).askFirst).toBe(false);
	expect((await settings(a)).userName).toBe("Jo");
	expect(JSON.parse(await readFile(policy, "utf8")).scopes).toEqual({});
});
it("requires approval at the tool gate despite an auto-approved chat", async () => {
	const { replace } = await config();
	await replace({ workspace: { locks: { askFirst: true } } });
	const { server, faux } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "hold.txt", content: "wait" }, { id: "managed" })]),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Write it" });
	const entry = await waitFor(async () =>
		(await server.db.approvals.list({ status: "pending" })).find((a) => a.toolCallId === "managed"),
	);
	expect(entry?.reason).toMatch(/administrator/);
	await server.runtime.stopChannel(chat.id);
});
it("rejects files that redirect workspaces or include unknown, fixed or conflicting keys", async () => {
	const { policy, installation, replace } = await config();
	for (const scopes of [
		{ workspace: { locks: { defaultWorkspaceDir: "/unexpected" } } },
		{ shortcuts: { locks: { palette: "Alt+B" } } },
		{ shortcuts: { defaults: { approvalAllow: "F2" } } },
		{ shortcuts: { locks: { palette: "Ctrl+R" } } },
	]) {
		await replace(scopes);
		expect(() => new WorkspacePolicy(policy, installation)).toThrow();
	}
	expect(() => readShortcutFile({ version: 1, bindings: { home: "Ctrl+L" } })).toThrow();
	expect(() => readShortcutFile({ version: 1, bindings: { unknown: null } })).toThrow();
});
it("never dispatches a shadowed personal shortcut over a lock and restores it when unlocked", () => {
	const personal = { newChat: "Alt+G" };
	const managed = resolveShortcuts({ personal, locks: { palette: "Alt+G", home: null } }, "other");
	expect(managed.fields.newChat?.blockedBy).toBe("palette");
	expect(managed.overrides).toEqual({ palette: "Alt+G", newChat: null, home: null });
	expect(resolveShortcuts({ personal }, "other").overrides).toEqual(personal);
});

it("retains the last accepted shortcut file when a live replacement collides with a managed command", async () => {
	const { policy, installation, replace } = await config();
	await replace({ shortcuts: { locks: { palette: "Alt+G" } } });
	const host = new WorkspacePolicy(policy, installation);
	await writeFile(installation, JSON.stringify({ version: 1, bindings: { home: "Alt+G" } }));
	host.reload();
	expect(host.installation?.state.status).toBe("stale");
	expect(host.installation?.read()).toEqual({ home: "Alt+B" });
	await replace({});
	host.reload();
	expect(host.installation?.state.status).toBe("current");
	expect(host.installation?.read()).toEqual({ home: "Alt+G" });
});

it("applies Code Mode limits to new calls in an existing chat and respects managed limits", async () => {
	const { replace } = await config();
	const { server, api, faux } = await startServer();
	const settings = async () => (await api<UserSettings>("/api/settings")).data;
	const patch = async (value: unknown) => api("/api/settings", { method: "PATCH", body: JSON.stringify(value) });
	expect(await settings()).toMatchObject({ codeSeconds: 30, codeMemoryMiB: 64 });
	for (const value of [
		{ codeSeconds: 0 },
		{ codeSeconds: 601 },
		{ codeMemoryMiB: 7 },
		{ codeMemoryMiB: 257 },
		{ codeMemoryMiB: 8.5 },
	]) {
		expect((await patch(value)).status).toBe(400);
	}
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const run = async (id: string) => {
		faux.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("codemode", { code: "return new ArrayBuffer(12000000).byteLength" }, { id })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(`Finished ${id}`),
		]);
		await server.runtime.sendMessage(chat.id, { content: `Run in Code Mode ${id}` });
		return await waitFor(async () => {
			const calls = (await server.runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []);
			const call = calls?.find((c) => c.id === id);
			return call && !(await server.runtime.isChannelRunning(chat.id)) ? call : undefined;
		});
	};
	expect((await patch({ codeSeconds: 300, codeMemoryMiB: 8 })).status).toBe(200);
	expect((await run("limited")).status).toBe("error");
	await replace({ workspace: { locks: { codeMemoryMiB: 64 } } });
	await api("/api/managed-policy/reload", { method: "POST" });
	expect((await patch({ codeMemoryMiB: 128 })).status).toBe(403);
	expect(await settings()).toMatchObject({ codeSeconds: 300, codeMemoryMiB: 64 });
	expect((await run("larger")).status).toBe("done");
});
