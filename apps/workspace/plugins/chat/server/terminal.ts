import type { ActiveWork, ChannelDetail, ChannelSummary, TranscriptToolCall } from "@tome/shared";
import {
	clipTerminal,
	terminalBox,
	terminalStack,
	terminalMarkdown,
	type TerminalMarkdown,
	terminalTable,
	terminalText,
	type TerminalApplication,
} from "@tome/kit/terminal";
import { lastTurnMessage } from "../latest-reply.js";
import { matchingToolCalls } from "../live-tools.js";

type ConversationTerminal = {
	initial: string;
	readOnly: boolean;
	load(id: string, signal: AbortSignal): Promise<ChannelDetail>;
	recent(signal: AbortSignal): Promise<ChannelSummary[]>;
	send(id: string, text: string, requestId: string, signal: AbortSignal): Promise<string>;
	active?(signal: AbortSignal): Promise<ActiveWork[]>;
	stop(id: string, runId: string, signal: AbortSignal): Promise<void>;
};

const commands = [
	["/help", "Show keyboard shortcuts"],
	["/chats", "Find a conversation"],
	["/open ID", "Open a chat by ID"],
	["/tasks", "View active work"],
	["/new", "Start a fresh chat"],
	["/stop", "Stop the active turn"],
	["/back", "Return to the chat"],
	["/quit", "Leave and keep work running"],
] as const;

function title(chat: ChannelSummary) {
	return chat.summary || chat.subagentRole || chat.opening || chat.name;
}

const assistant = terminalMarkdown("**tome**");
function assistantLines(text: string) {
	if (!text.includes("\n")) return [terminalMarkdown(`**tome**   ${text}`)];
	const body = text.split("\n", 8193).length > 8192 ? text : terminalMarkdown(text);
	return [assistant, body];
}

function toolLine(call: TranscriptToolCall) {
	const target = call.arguments.path ?? call.arguments.command;
	return `  ${call.name}  ${call.parked && call.status === "running" ? "waiting" : call.status}${typeof target === "string" ? `  ${target.slice(0, 160)}` : ""}`;
}

function taskLines(tasks: ActiveWork[], chats: ChannelSummary[], width: number) {
	if (!tasks.length) return ["No active tasks."];
	const titles = new Map(chats.map((chat) => [chat.id, title(chat)]));
	const rows = tasks.map(
		(item) =>
			[
				titles.get(item.channelId) ?? "",
				item.channelId,
				item.phase?.replace("_", " ") ?? item.state,
				item.tasks,
				item.steering + item.followUps,
			] as const,
	);
	if (width < 60)
		return rows.flatMap(([chat, id, status, count, queue]) => [
			`${id}  ${clipTerminal(chat, Math.max(0, width - id.length - 2))}`,
			`${status}  Tasks ${count}  Queue ${queue}`,
		]);
	return terminalTable(
		[
			{ title: "Chat" },
			{ title: "ID" },
			{ title: "Status" },
			{ title: "Tasks", align: "right" },
			{ title: "Queue", align: "right" },
		],
		rows,
	)(width);
}

export function chatTerminal(host: ConversationTerminal): TerminalApplication {
	const available = commands.filter(([command]) => command !== "/tasks" || host.active);
	const names = available.map(([command]) => (command === "/open ID" ? "/open " : command));
	const shortcuts = terminalStack(
		terminalText("Type a message to start work. Type / and press Tab to complete a command."),
		terminalTable([{ title: "Command" }, { title: "Action" }], available, { wrap: true }),
		terminalText(
			"Page Up and Page Down scroll. Ctrl+O adds a line. Ctrl+U clears the input. Ctrl+Z undoes and Ctrl+Y redoes.",
		),
	);
	let current = host.initial;
	let displayedRun: string | null = null;
	let display: "conversation" | "chats" | "help" | "tasks" = "conversation";
	let retry: { id: string; text: string; requestId: string } | undefined;
	const fullStatus = host.active ? "/help   /chats   /new   /tasks   /quit" : "/help   /chats   /new   /quit";
	const narrowStatus = host.active ? "/help  /chats  /tasks  /quit" : "/help  /chats  /quit";
	const pickerHints = "Type to filter   ↑↓   Enter to open   Esc to go back";
	function select(id: string) {
		current = id;
		displayedRun = null;
		retry = undefined;
	}
	async function choose(id: string | null, signal: AbortSignal) {
		if (id !== null) {
			if (!id) throw new Error("Choose a chat ID.");
			const detail = await host.load(id, signal);
			if (host.readOnly && !detail.readOnly) throw new Error("Open a read-only chat in this session.");
			select(detail.channel.id);
		}
		display = "conversation";
	}
	return {
		multiline: true,
		completions(prefix, signal) {
			if (!prefix.startsWith("/open ")) return names;
			return host.recent(signal).then((chats) => chats.map(({ id }) => `/open ${id}`));
		},
		async read(signal, size) {
			const width = Math.max(1, (size?.columns ?? 80) - 1);
			const status = width < fullStatus.length ? narrowStatus : fullStatus;
			if (display === "help")
				return { title: "tome   Help", lines: terminalBox("Keyboard", shortcuts)(width), status: "/back   /quit" };
			if (display === "tasks" && host.active) {
				const [tasks, chats] = await Promise.all([host.active(signal), host.recent(signal)]);
				return {
					title: "tome   Active work",
					lines: taskLines(tasks, chats, width),
					status: "/open ID  /chats  /back  /quit",
				};
			}
			if (display === "chats") {
				const recent = await host.recent(signal);
				return {
					title: "tome   Recent chats",
					lines: [],
					picker: {
						items: recent
							.slice(0, 100)
							.map((c) => ({ id: c.id, label: title(c), hint: c.busy ? `Running · ${c.id}` : c.id })),
						empty: recent.length
							? "No chats match. Ctrl+U clears the filter."
							: "No conversations yet. Type /new to start.",
						choose,
					},
					status: width < pickerHints.length ? "Filter  ↑↓  Enter open  Esc" : pickerHints,
				};
			}
			if (!current)
				return {
					title: `tome   New chat${host.readOnly ? "   Read only" : ""}`,
					lines: ["What would you like to work on?"],
					status,
				};
			const { channel, messages, streaming, pendingApprovals, readOnly, subagents, compaction } = await host.load(
				current,
				signal,
			);
			signal.throwIfAborted();
			displayedRun = channel.id === current ? streaming.runId : null;
			const live = new Map(streaming.toolCalls.map((call) => [call.id, call]));
			const latest = streaming.active && live.size ? lastTurnMessage(messages) : undefined;
			const matches = matchingToolCalls(latest, streaming.toolCalls, streaming.assistantEntryId);
			const lines: (string | TerminalMarkdown)[] = [];
			for (const message of messages.slice(-60)) {
				const text = (message.errorMessage ?? message.content).slice(-16000);
				if (message.role === "user") lines.push(`You   ${text}`);
				else lines.push(...assistantLines(text));
				for (const tool of message.toolCalls ?? []) {
					if (message !== latest || !matches?.has(tool.id)) lines.push(toolLine(tool));
					else if (tool.status !== "running") live.set(tool.id, tool);
				}
			}
			if (compaction) lines.push(compaction.retryAt ? "Retrying context compaction…" : "Compacting context…");
			if (streaming.text) lines.push(...assistantLines(streaming.text.slice(-16000)));
			for (const call of live.values()) lines.push(toolLine(call));
			for (const child of subagents) lines.push(`  ${child.role}   ${child.status}`);
			const waiting = pendingApprovals.length || subagents.some((t) => t.status === "waiting_approval");
			return {
				title: `tome   ${title(channel)}${readOnly ? "   Read only" : ""}`,
				lines: [],
				content: lines,
				status: waiting
					? "Approval needed. Review in the workspace."
					: channel.busy || streaming.active
						? `${streaming.retry ? "Retrying the model request…" : streaming.thinkingActive ? "Thinking…" : "Working…"}   /stop   /quit`
						: status,
			};
		},
		async submit(line, signal) {
			if (line === "/tasks" && host.active) {
				display = "tasks";
				return;
			}
			if (line === "/help" || line === "/chats") {
				display = line === "/help" ? "help" : "chats";
				return;
			}
			if (line === "/new") {
				select("");
			} else if (line.startsWith("/open ")) {
				return choose(line.slice(6).trim(), signal);
			} else if (line === "/stop") {
				if (!current || display !== "conversation") throw new Error("Open a chat first.");
				if (!displayedRun) throw new Error("No active turn is displayed.");
				await host.stop(current, displayedRun, signal);
			} else if (line !== "/back") {
				if (line.startsWith("/") || display !== "conversation")
					throw new Error("Use /help for commands or /back to return.");
				if (!retry || retry.id !== current || retry.text !== line)
					retry = { id: current, text: line, requestId: crypto.randomUUID() };
				select(await host.send(current, line, retry.requestId, signal));
			}
			display = "conversation";
		},
	};
}
