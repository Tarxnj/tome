import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { TerminalSessions } from "@tome/environments/node";
import { expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { createTomeServer } from "../../../src/http/http-server.js";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import * as terminals from "../server/terminals.js";

it("keeps a terminal read valid when the output limit splits a four-byte character", async () => {
	const visible = "x".repeat(31999);
	const enabled = vi.spyOn(terminals, "hasNamedTerminals").mockReturnValue(true);
	const read = vi.spyOn(TerminalSessions.prototype, "observe").mockResolvedValue({
		cursor: { instance: "shell", offset: 32003 },
		skipped: 0,
		reset: false,
		foreground: "shell",
		columns: 110,
		rows: 32,
		text: `🙂${visible}`,
	});
	try {
		const { server, faux } = await startServer();
		const agentId = "agent-tome";
		await server.db.updateAgent(agentId, { enabledTools: ["terminal"] });
		const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("terminal", { action: "read" }, { id: "screen" })]),
			fauxAssistantMessage("Done"),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Read the terminal" });
		await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
		expect(read).toHaveBeenCalledOnce();
		const messages = (await server.runtime.getChannelDetail(chat.id))?.messages;
		const result = messages?.flatMap((m) => m.toolCalls ?? []).find((c) => c.id === "screen")?.result;
		expect(result).toBe(visible);
	} finally {
		read.mockRestore();
		enabled.mockRestore();
	}
});

async function buildShell() {
	const { server, api, dataDir, faux } = await startServer();
	const agentId = "agent-tome";
	await server.db.updateAgent(agentId, { enabledTools: ["terminal"] });
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const { defaultWorkspaceDir } = await server.db.getSettings();
	const original = terminals.chatTerminals(dataDir, chat.id, defaultWorkspaceDir);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("terminal", { action: "open", name: "build" }, { id: "shell" })]),
		fauxAssistantMessage("Done"),
	]);
	const open = () => server.runtime.sendMessage(chat.id, { content: "Open a build terminal" });
	return { server, api, dataDir, agentId, chat, defaultWorkspaceDir, original, open };
}

it.skipIf(process.platform === "win32" || !terminals.hasNamedTerminals())(
	"types initial input on open and sends editing keys before Enter",
	async () => {
		const { server, dataDir, faux } = await startServer();
		const agentId = "agent-tome";
		await server.db.updateAgent(agentId, { enabledTools: ["terminal"] });
		const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const { defaultWorkspaceDir } = await server.db.getSettings();
		const session = terminals.chatTerminals(dataDir, chat.id, defaultWorkspaceDir);
		faux.setResponses([
			fauxAssistantMessage([
				fauxToolCall("terminal", { action: "open", text: "printf 'VALUE_%s\\n' abcX" }, { id: "initial" }),
			]),
			fauxAssistantMessage([fauxToolCall("terminal", { action: "send", key: "BSpace" }, { id: "erase" })]),
			fauxAssistantMessage([fauxToolCall("terminal", { action: "send", key: "Enter" }, { id: "run" })]),
			fauxAssistantMessage("Done"),
		]);
		try {
			await server.runtime.sendMessage(chat.id, { content: "Open and edit a command in a named terminal." });
			await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
			await expect.poll(() => session.read("main")).toMatch(/VALUE_abc(?:\n|$)/);
		} finally {
			for (const name of await session.list()) await session.close(name);
		}
	},
);

it.skipIf(!terminals.hasNamedTerminals())(
	"routes shells by folder and closes them on chat deletion after a restart",
	async () => {
		const { server, api, dataDir, agentId, chat, defaultWorkspaceDir, original, open } = await buildShell();
		const other = await server.runtime.createChannel({ agentId });
		const workspaceDir = join(server.db.workspacesDir, "next");
		const current = terminals.chatTerminals(dataDir, chat.id, workspaceDir);
		const sibling = terminals.chatTerminals(dataDir, other.id, defaultWorkspaceDir);
		const url = `/api/terminals?agentId=${agentId}&channelId=${chat.id}`;
		const attached = async (scope: TerminalSessions, marker: "first" | "second") => {
			await scope.send(
				"build",
				process.platform === "win32" ? `echo SCOPE_^${marker}` : `printf 'SCOPE_%s\\n' ${marker}`,
				"Enter",
			);
			const socket = new WebSocket(
				`${server.url.replace("http:", "ws:")}/ws/computers/${agentId}/terminal?channelId=${chat.id}&session=build`,
				[`tome-token.${server.token}`],
			);
			let output = "";
			socket.on("message", (data) => {
				output += data.toString();
			});
			try {
				return await waitFor(() => output.match(/SCOPE_(first|second)/)?.[1]);
			} finally {
				socket.close();
			}
		};
		try {
			await sibling.open("build");
			await open();
			await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
			expect((await api(url)).data).toEqual(["build"]);
			expect(await attached(original, "first")).toBe("first");
			const change = await api(`/api/agents/${agentId}`, {
				method: "PATCH",
				body: JSON.stringify({ workspaceDir }),
			});
			expect(change.status).toBe(200);
			expect((await api(url)).data).toEqual([]);
			await current.open("build");
			expect(await attached(current, "second")).toBe("second");
			await server.close();
			const restarted = await createTomeServer({ dataDir, port: 0, webDistDir: null });
			try {
				expect(await original.list()).toEqual(["build"]);
				expect(await current.list()).toEqual(["build"]);
				expect(await restarted.runtime.deleteChannel(chat.id)).toBe(true);
				expect(await current.list()).toEqual([]);
				expect(await original.list()).toEqual([]);
				expect(await sibling.list()).toEqual(["build"]);
			} finally {
				await restarted.close();
			}
		} finally {
			for (const scope of [original, current, sibling])
				for (const name of await scope.list()) await scope.close(name);
		}
	},
);

it.skipIf(!terminals.hasNamedTerminals())("closes a shell that finishes starting after chat deletion", async () => {
	const { api, chat, original, open } = await buildShell();
	const start = TerminalSessions.prototype.open;
	let deleted: number | undefined;
	const delayed = vi.spyOn(TerminalSessions.prototype, "open").mockImplementationOnce(async function (
		this: TerminalSessions,
		name,
	) {
		const response = await api(`/api/channels/${chat.id}`, { method: "DELETE" });
		await start.call(this, name);
		deleted = response.status;
	});
	try {
		await open();
		expect(await waitFor(() => deleted)).toBe(200);
		await expect.poll(() => original.list()).toEqual([]);
	} finally {
		delayed.mockRestore();
		for (const name of await original.list()) await original.close(name);
	}
});

it.skipIf(!terminals.hasNamedTerminals())(
	"closes named shells only for the deleted chat after its checkout moves",
	async () => {
		const { server, api, dataDir } = await startServer();
		await server.db.updateAgent("agent-tome", { enabledTools: ["terminal"] });
		const { id: agentId } = await server.db.createProject({
			name: "Checkout",
			projectMachine: "",
			enabledTools: ["terminal"],
		});
		const chat = await server.runtime.createChannel({ agentId });
		const other = await server.runtime.createChannel({ agentId });
		const folder = join(dataDir, "checkout");
		await mkdir(join(folder, ".git"), { recursive: true });
		for (const row of [chat, other])
			await server.db.sqlite.run("INSERT INTO tome_app_checkouts VALUES(?,?,?)", row.id, folder, "review");
		const selected = terminals.chatTerminals(dataDir, chat.id, folder);
		const sibling = terminals.chatTerminals(dataDir, other.id, folder);
		try {
			await selected.open("build");
			await selected.open("tasks");
			await sibling.open("build");
			const url = `/api/terminals?agentId=${agentId}&channelId=${chat.id}`;
			expect((await api(url)).data).toEqual(["build", "tasks"]);
			// Windows locks the working directory while a shell is inside it.
			for (const scope of [selected, sibling]) {
				for (const name of await scope.list()) {
					await scope.send(
						name,
						process.platform === "win32" ? "cd .. && echo LEFT_^FOLDER" : "cd .. && echo LEFT_''FOLDER",
						"Enter",
					);
					await expect.poll(() => scope.read(name)).toContain("LEFT_FOLDER");
				}
			}
			await rename(folder, join(dataDir, "moved"));
			expect((await api(`/api/channels/${chat.id}`, { method: "DELETE" })).status).toBe(200);
			expect(await selected.list()).toEqual([]);
			expect(await sibling.list()).toEqual(["build"]);
		} finally {
			for (const scope of [selected, sibling]) for (const name of await scope.list()) await scope.close(name);
		}
	},
);

it.skipIf(!terminals.hasNamedTerminals())(
	"closes shells in a deleted project without touching sibling projects in the same folder",
	async () => {
		const { server, api, dataDir } = await startServer();
		const workspaceDir = join(dataDir, "shared");
		const create = async (name: string) => {
			const { id } = await server.db.createProject({
				name,
				projectMachine: "",
				workspaceDir,
				enabledTools: ["terminal"],
			});
			const chat = await server.runtime.createChannel({ agentId: id });
			return { id, sessions: terminals.chatTerminals(dataDir, chat.id, workspaceDir) };
		};
		const project = await create("Source");
		const sibling = await create("Other");
		try {
			await project.sessions.open("build");
			await sibling.sessions.open("build");
			expect((await api(`/api/agents/${project.id}`, { method: "DELETE" })).status).toBe(200);
			expect(await project.sessions.list()).toEqual([]);
			expect(await sibling.sessions.list()).toEqual(["build"]);
		} finally {
			for (const { sessions } of [project, sibling])
				for (const name of await sessions.list()) await sessions.close(name);
		}
	},
);

it.skipIf(!terminals.hasNamedTerminals())("keeps a deletion final if the terminal server is unavailable", async () => {
	const { server, api } = await startServer();
	const { id } = await server.runtime.createChannel({ agentId: "agent-tome" });
	const list = vi.spyOn(TerminalSessions.prototype, "list").mockRejectedValueOnce(new Error("private server path"));
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	try {
		const remove = () => api(`/api/channels/${id}`, { method: "DELETE" });
		expect((await remove()).status).toBe(200);
		expect((await remove()).status).toBe(404);
		expect(list).toHaveBeenCalledOnce();
		expect(warn.mock.calls).toEqual([["A terminal could not be closed after deleting its chat."]]);
	} finally {
		list.mockRestore();
		warn.mockRestore();
	}
});
