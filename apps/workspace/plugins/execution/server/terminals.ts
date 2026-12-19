import { defineExtension, defineTool } from "@tome/agent";
import { TerminalSessions } from "@tome/environments/node";
import { Type } from "typebox";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { scrubbedChildEnv } from "../../../src/security.js";
import { mkdirSync, existsSync } from "node:fs";
import { delimiter, join } from "node:path";

export function hasTmux() {
	return (process.env.PATH ?? "").split(delimiter).some((path) => path && existsSync(join(path, "tmux")));
}

export function chatTerminals(dataDir: string, channelId: string, cwd: string) {
	return new TerminalSessions({ scope: JSON.stringify([dataDir, channelId, cwd]), cwd, env: scrubbedChildEnv() });
}

export function terminalExtension(host: ExtensionHost) {
	const terminal = defineTool({
		name: "terminal",
		replay: "unsafe",
		description:
			"Keep a named shell running in this chat. Open it once, send text with an optional key, read the screen, or close it. Programs survive app restarts. Use bash for one command.",
		parameters: Type.Object({
			action: Type.Enum(["open", "send", "read", "list", "close"]),
			name: Type.Optional(Type.String({ pattern: "^[a-zA-Z][a-zA-Z0-9_-]{0,47}$" })),
			text: Type.Optional(Type.String({ maxLength: 16384 })),
			key: Type.Optional(Type.Enum(["Enter", "C-c", "C-d", "Escape", "Tab", "Up", "Down"])),
			lines: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
		}),
		async execute({ action, name = "main", text = "", key, lines }, api) {
			const { workspaceDir, ctx } = await host.resolveToolContext(api);
			const sessions = chatTerminals(host.db.dataDir, ctx.channelId, workspaceDir);
			let reply: string;
			switch (action) {
				case "list":
					reply = (await sessions.list()).join("\n") || "No running terminals.";
					break;
				case "open":
					mkdirSync(workspaceDir, { recursive: true });
					await sessions.open(name);
					reply = `Opened ${name}`;
					break;
				case "close":
					await sessions.close(name);
					reply = `Closed ${name}`;
					break;
				case "send":
					if (!text && !key) throw new Error("Supply text or a key.");
					await sessions.send(name, text, key);
					reply = `Sent to ${name}. Read its screen to check the result.`;
					break;
				case "read":
					reply = (await sessions.read(name, lines)).slice(-32000) || "(empty screen)";
					break;
			}
			return { output: [{ type: "text", text: reply }], details: { name, action } };
		},
	});
	return defineExtension({ name: "tome-terminals", tools: [terminal] });
}
