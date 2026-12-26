import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import * as paths from "../../../src/app-paths.js";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";
import { runningInstallation } from "../server/installation.js";

const { start, directory } = useChatHost();
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

it("reports a revision only for a source installation with a checked out commit", async () => {
	const root = directory();
	const appRoot = join(root, "apps/workspace");
	vi.spyOn(paths, "appRoot", "get").mockReturnValue(appRoot);
	mkdirSync(join(appRoot, "src"), { recursive: true });
	expect(await runningInstallation()).toMatchObject({
		kind: "packaged",
		appRoot,
		sourceRoot: null,
		plugins: null,
		api: null,
		checkoutRevision: null,
	});

	mkdirSync(join(root, "packages/agent"), { recursive: true });
	writeFileSync(join(root, "packages/agent/package.json"), "{}");
	writeFileSync(join(appRoot, "src/app-paths.ts"), "");
	expect(await runningInstallation()).toMatchObject({
		kind: "source",
		sourceRoot: root,
		plugins: join(appRoot, "plugins"),
		api: join(appRoot, "src/extensions/v1.ts"),
		checkoutRevision: null,
	});
	const git = (...args: string[]) =>
		execFileSync("git", args, { cwd: root, env: { PATH: process.env.PATH }, encoding: "utf8" }).trim();
	git("init", "-q");
	expect((await runningInstallation()).checkoutRevision).toBeNull();
	const author = ["-c", "user.name=Local", "-c", "user.email=local@example.invalid"];
	git(...author, "commit", "--no-gpg-sign", "--allow-empty", "-qm", "Base");
	expect((await runningInstallation()).checkoutRevision).toBe(git("rev-parse", "HEAD"));

	writeFileSync(join(root, "git"), "#!/bin/sh\necho 'revision unavailable'\n", { mode: 0o700 });
	vi.stubEnv("PATH", root);
	expect((await runningInstallation()).checkoutRevision).toBeNull();
});

it("names the missing computer service when the profile allows a local preview", async () => {
	const host = await start({ disabledApps: ["computer"] });
	const agentId = "agent-tome";
	await host.live.db.updateAgent(agentId, { enabledTools: ["bash", "preview_app"] });
	const chat = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const grant = await host.call(`/api/channels/${chat.id}/device-work`, {
		method: "POST",
		body: JSON.stringify({ action: "grant" }),
	});
	expect(grant.ok).toBe(true);
	const result = await toolTurn(host, chat.id, "inspect_tome", {});
	expect(result.isError, result.text).toBe(false);
	const info = JSON.parse(result.text);
	expect(info.tools).toContain("bash");
	expect(info.unavailable.preview_app).toBe("The computer service is off.");
});

it("explains tool restrictions to the granted chat without listing active tools as unavailable", async () => {
	vi.stubEnv("PATH", directory());
	vi.stubEnv("TOME_MACHINES", "studio");
	const host = await start({ disabledExtensions: ["web"] });
	const access = await host.call("/api/machines/work", {
		method: "PUT",
		body: JSON.stringify({ machine: "studio", revision: 0, agents: [] }),
	});
	expect(access.ok).toBe(true);
	const agentId = "agent-tome";
	await host.live.db.updateAgent(agentId, {
		enabledTools: [
			"read",
			"powershell",
			"preview_app",
			"spawn_subagent",
			"message_subagent",
			"delegate_to_agent",
			"check_subagent",
			"remote_command",
			"web_fetch",
		],
		allowSubagents: false,
		allowDelegation: false,
	});
	const chat = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const grant = await host.call(`/api/channels/${chat.id}/device-work`, {
		method: "POST",
		body: JSON.stringify({ action: "grant" }),
	});
	expect(grant.ok).toBe(true);
	const result = await toolTurn(host, chat.id, "inspect_tome", {});
	expect(result.isError, result.text).toBe(false);
	const { tools, unavailable } = JSON.parse(result.text);
	expect(tools).toEqual(expect.arrayContaining(["read", "check_subagent", "inspect_tome"]));
	expect(unavailable).toMatchObject({
		bash: "Unavailable under this profile or project.",
		preview_app: "This profile or project needs Bash for local preview.",
		powershell: "Unavailable in this session.",
		web_fetch: "Host disabled the web tool group.",
		spawn_subagent: "Subagents disabled.",
		message_subagent: "Subagents disabled.",
		delegate_to_agent: "Delegation disabled.",
		remote_command: "Requires a linked machine and permission to use it.",
	});
	for (const tool of tools) expect(unavailable).not.toHaveProperty(tool);
});
