import { defineExtension, defineTool } from "@tome/agent";
import { TerminalSessions } from "@tome/environments/node";
import { Type } from "typebox";
import type { TomeDb } from "../../../src/storage/database.js";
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

export async function removeWithTerminals<T>(
	db: TomeDb,
	target: { channelId: string } | { agentId: string },
	remove: () => Promise<T>,
) {
	if (db.isolateWorkspaces || !hasTmux()) return remove();
	// Capture current and earlier folders before the channel deletion cascades.
	const channel = "channelId" in target;
	const sessions = await db.sqlite.all<{ id: string; folder: string }>(
		`WITH chats AS (SELECT id, agent_id FROM tome_app_channels WHERE ${channel ? "id" : "agent_id"}=?)
		 SELECT c.id, coalesce(w.folder, a.workspace_dir) AS folder FROM chats c
		 JOIN tome_app_agents a ON a.id=c.agent_id LEFT JOIN tome_app_checkouts w ON w.channel=c.id
		 UNION SELECT c.id, f.folder FROM chats c JOIN tome_app_terminal_folders f ON f.channel=c.id`,
		channel ? target.channelId : target.agentId,
	);
	const deleted = await remove();
	if (deleted) {
		for (const { id, folder } of sessions)
			await closeChatTerminals(db.dataDir, id, folder).catch(() =>
				console.warn("A terminal could not be closed after deleting its chat."),
			);
	}
	return deleted;
}

export async function closeChatTerminals(dataDir: string, channelId: string, cwd: string) {
	if (!hasTmux()) return;
	const sessions = chatTerminals(dataDir, channelId, cwd);
	await Promise.all((await sessions.list()).map((name) => sessions.close(name)));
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
					await host.db.sqlite.run(
						"INSERT OR IGNORE INTO tome_app_terminal_folders(channel, folder) VALUES (?,?)",
						ctx.channelId,
						workspaceDir,
					);
					await sessions.open(name);
					if (!(await host.db.getChannel(ctx.channelId))) {
						await sessions.close(name);
						throw new Error("The chat was deleted while opening the terminal.");
					}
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
					reply =
						(await sessions.read(name, lines)).slice(-32000).replace(/^\p{Surrogate}/u, "") || "(empty screen)";
					break;
			}
			return { output: [{ type: "text", text: reply }], details: { name, action } };
		},
	});
	return defineExtension({ name: "tome-terminals", tools: [terminal] });
}
