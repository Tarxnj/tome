import { defineExtension, wrapTool } from "@tome/agent";
import { NodeExecutionEnv } from "@tome/environments";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { cleanups, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { onMachine } from "../../execution/server/remote-workspace.js";

it.skipIf(process.platform === "win32")(
	"offers PowerShell only by grant and keeps it local, scrubbed and noninteractive",
	async () => {
		const bin = mkdtempSync(join(tmpdir(), "tome-shell-"));
		cleanups.push(async () => {
			vi.unstubAllEnvs();
			await rm(bin, { recursive: true, force: true });
		});
		const path = join(bin, "pwsh");
		writeFileSync(
			path,
			`#!${process.execPath}
require("node:fs").writeFileSync("captured.json", JSON.stringify({
 args: process.argv.slice(2), private: process.env.POWERSHELL_TELEMETRY_OPTOUT, secret: process.env.PRIVATE_EXAMPLE
}));
console.log("on desktop");
`,
			{ mode: 0o700 },
		);
		vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
		vi.stubEnv("PRIVATE_EXAMPLE", "private");
		class OtherMachine extends NodeExecutionEnv {
			override readonly id = "ssh:other";
		}
		let moved = false;
		const dispatch = wrapTool("powershell", (tool) => ({
			...tool,
			execute(args, api, execution) {
				return tool.execute(args, moved ? { ...api, env: new OtherMachine({ cwd: bin }) } : api, execution);
			},
		}));
		const { server, faux, api } = await startServer(false, {
			extensions: [defineExtension({ name: "switch-machine", wraps: [dispatch] })],
		});
		const { data } = await api<{ shellTools?: string[] }>("/api/bootstrap");
		expect(data.shellTools).toContain("powershell");
		const base = expectPresent(await server.db.getAgent("agent-tome"));
		expect(await server.runtime.availableTools(base, false)).not.toContain("powershell");
		await server.db.updateAgent(base.id, { enabledTools: ["read", "powershell"] });
		const agent = expectPresent(await server.db.getAgent(base.id));
		expect(await server.runtime.availableTools(agent, true)).not.toContain("powershell");
		expect(onMachine(server.db, agent, "other").enabledTools).not.toContain("powershell");
		const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
		mkdirSync(agent.workspaceDir, { recursive: true });
		const command = "Get-Location";
		faux.setResponses([
			(ctx) => {
				expect(getCurrentTools(ctx.messages).map((t) => t.name)).toContain("powershell");
				return fauxAssistantMessage([fauxToolCall("powershell", { command }, { id: "where" })], {
					stopReason: "toolUse",
				});
			},
			fauxAssistantMessage("Done"),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Where are we?" });
		await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 4000);
		const capture = JSON.parse(readFileSync(join(agent.workspaceDir, "captured.json"), "utf8"));
		expect(capture).toEqual({
			args: ["-NoProfile", "-NonInteractive", "-Command", expect.stringContaining(command)],
			private: "1",
		});
		const calls = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages.flatMap(
			(m) => m.toolCalls ?? [],
		);
		expect(calls).toMatchObject([{ name: "powershell", details: { exitCode: 0 } }]);

		moved = true;
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("powershell", { command }, { id: "late" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Unavailable"),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Check again after moving" });
		await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 4000);
		const current = expectPresent(await server.runtime.getChannelDetail(chat.id));
		expect(current.messages.flatMap((m) => m.toolCalls ?? []).at(-1)).toMatchObject({
			id: "late",
			isError: true,
			result: expect.stringContaining("this computer only"),
		});
	},
);
