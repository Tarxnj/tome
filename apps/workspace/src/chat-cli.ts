import { parseArgs } from "node:util";
import { inboxFlags, inboxRequest } from "../plugins/inbox/server/cli.js";
import { createInterface } from "node:readline/promises";
import { setTimeout as delay } from "node:timers/promises";
import { commandText, type ChannelDetail, type ChannelSummary } from "@tome/shared";

const lists = ["agents", "skills", "tools"];
export const chatCommands = [
	"chat",
	"run",
	"chats",
	"inbox",
	"show",
	"wait",
	"stop",
	"status",
	"restart",
	"approvals",
	"approve",
	"deny",
	...lists,
	"fork",
	"compact",
];

export async function chatCli(command: string, args: string[]) {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			...inboxFlags,
			port: { type: "string", default: process.env.TOME_PORT ?? "4188" },
			agent: { type: "string", multiple: true },
			chat: { type: "string" },
			skill: { type: "string" },
			"read-only": { type: "boolean" },
			json: { type: "boolean" },
			timeout: { type: "string", default: "300" },
		},
	});
	if (values.agent && values.agent.length > 1) throw new Error("Supply only one agent ID.");
	const agentId = values.agent?.[0];
	const port = Number(values.port);
	const seconds = Number(values.timeout);
	if ([agentId, values.chat, values.skill].some((value) => value !== undefined && !value.trim()))
		throw new Error("Supply a nonempty ID or skill name.");
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid port.");
	if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("Set --timeout to a positive number of seconds.");
	const prompt = positionals.join(" ").trim();
	const send = command === "chat" || command === "run";
	if (command !== "inbox" && Object.keys(inboxFlags).some((key) => Object.hasOwn(values, key)))
		throw new Error("Inbox options require the inbox command.");
	const inbox = command === "inbox" ? inboxRequest(positionals, values) : undefined;
	if (!send && (values.chat || agentId || values["read-only"] || values.skill))
		throw new Error("Chat options require run or chat.");
	if (values.chat && (agentId || values["read-only"]))
		throw new Error("Use --agent and --read-only only when starting a chat.");
	const needsId = ["show", "wait", "approve", "deny", "stop", "fork", "compact"].includes(command);
	if (!send && !inbox && (positionals.length !== (needsId ? 1 : 0) || (needsId && !prompt)))
		throw new Error(needsId ? "Supply one ID." : "Unexpected arguments.");
	if (command === "run" && !prompt && !values.skill) throw new Error("Supply a message or --skill.");
	const url = `http://127.0.0.1:${port}`;
	const home = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) }).catch(() => {
		throw new Error("Start the tome host or select its port with --port.");
	});
	const cookie = home.headers.get("set-cookie")?.split(";")[0] ?? "";
	await home.body?.cancel();
	if (!cookie.startsWith("tome_app_session=")) throw new Error("No local tome session.");
	async function request<T>(path: string, body?: object): Promise<T> {
		const res = await fetch(`${url}/api/${path}`, {
			method: body ? "POST" : "GET",
			headers: { cookie, origin: url, "content-type": "application/json" },
			body: body ? JSON.stringify(body) : null,
			redirect: "error",
			signal: AbortSignal.timeout(command === "restart" ? 65_000 : 30_000),
		});
		if (command === "restart" && res.status === 404)
			throw new Error("Restart requires a managed installation running in an interactive terminal.");
		if (!res.ok) throw new Error((await res.text()).slice(0, 600));
		return res.json();
	}
	const print = (result: unknown) => console.log(JSON.stringify(result, null, values.json ? undefined : 2));
	const channelPath = (id: string) => `channels/${encodeURIComponent(id)}`;
	const id = positionals[0] ?? "";
	process.exitCode = 0;
	if (inbox) return print(await request(inbox.path, inbox.body));
	if (!send && command !== "wait") {
		switch (command) {
			case "status":
				return print({ ...(await request<object>("health")), port });
			case "restart":
				return print(await request("installation", { action: "restart" }));
			case "approve":
			case "deny":
				return print(
					await request(`approvals/${encodeURIComponent(id)}/decide`, {
						decision: command === "approve" ? "allow_once" : "deny",
					}),
				);
			case "approvals":
				return print(await request("approvals?status=pending"));
			case "chats":
				return print(await request("channels"));
			case "show":
				return print(await request(channelPath(id)));
			case "stop":
			case "fork":
			case "compact":
				return print(await request(`${channelPath(id)}/${command}`, {}));
			default:
				return print(await request(command));
		}
	}
	let channelId = send ? (values.chat ?? "") : id;
	async function turn(text: string, skillSlug?: string) {
		let submissionId: number | undefined;
		if (send) {
			const response = await request<{ channel: ChannelSummary; submissionId: number }>(
				channelId ? `${channelPath(channelId)}/messages` : "channels",
				channelId
					? { content: text, skillSlug, delivery: "reject" }
					: { agentId: agentId, message: text, readOnly: values["read-only"], skillSlug },
			);
			channelId = response.channel.id;
			submissionId = response.submissionId;
			if (!Number.isSafeInteger(submissionId)) throw new Error("The host did not return a message receipt.");
		}
		if (!values.json) process.stderr.write(`Chat ${channelId}\n`);
		const until = Date.now() + seconds * 1000;
		function finish(failed: boolean, content: string) {
			process.exitCode = failed ? 1 : 0;
			if (values.json) print({ channelId, status: failed ? "error" : "done", content });
			else console.log(content);
		}
		for (;;) {
			if (submissionId !== undefined) {
				const result = await request<
					| { status: "running" }
					| { status: "approval"; approvals: ChannelDetail["pendingApprovals"]; waiting: string[] }
					| { status: "done" | "error"; content: string }
				>(`${channelPath(channelId)}/submissions/${submissionId}`);
				if (result.status === "approval") {
					process.exitCode = 2;
					return print({ channelId, ...result });
				}
				if (result.status !== "running") return finish(result.status === "error", result.content);
			} else {
				const { channel, messages, pendingApprovals, streaming, subagents } = await request<ChannelDetail>(
					channelPath(channelId),
				);
				const waiting = subagents
					.filter((task) => task.status === "waiting_approval")
					.map((task) => task.childChannelId);
				if (pendingApprovals.length || waiting.length) {
					process.exitCode = 2;
					return print({ channelId, status: "approval", approvals: pendingApprovals, waiting });
				}
				if (!channel.busy && !streaming.active) {
					const reply = messages.at(-1);
					const failed =
						reply?.role !== "assistant" ||
						reply.stopReason === "error" ||
						reply.stopReason === "aborted" ||
						!!reply.errorMessage;
					const content =
						reply?.errorMessage || (reply?.role === "assistant" ? reply.content : "No assistant response.");
					return finish(failed, content);
				}
			}
			if (Date.now() >= until) {
				process.exitCode = 3;
				return print({ channelId, status: "running" });
			}
			await delay(300);
		}
	}
	if (command !== "chat") return turn(prompt, values.skill);
	async function chatLine(line: string) {
		const action = commandText(line);
		if (!action) return turn(line);
		const { args, slug } = action;
		const shortcuts = ["help", "status", "fork", "compact", "quit", ...lists];
		if (!shortcuts.includes(slug)) return turn(args, slug);
		if (args) throw new Error(`/${slug} takes no arguments.`);
		if (slug === "help")
			return print({ commands: shortcuts.map((name) => `/${name}`), skill: "/skill-name your message" });
		if (lists.includes(slug)) return print(await request(slug));
		if (!channelId) return print({ status: "No conversation yet." });
		const path = channelPath(channelId);
		if (slug === "status") {
			const { channel, usage, readOnly } = await request<ChannelDetail>(path);
			return print({ channelId, busy: channel.busy, readOnly, usage });
		}
		if (slug === "fork") {
			const branch = await request<ChannelSummary>(`${path}/fork`, {});
			channelId = branch.id;
			return print({ channelId });
		}
		if (slug === "compact") return print(await request(`${path}/compact`, {}));
	}
	if (values.skill) await turn(prompt, values.skill);
	else if (prompt.toLowerCase() === "/quit") return;
	else if (prompt) await chatLine(prompt);
	if (process.exitCode !== 0) return;
	const lines = createInterface({ input: process.stdin, output: process.stderr, prompt: "> " });
	try {
		if (process.stdin.isTTY) lines.prompt();
		for await (const raw of lines) {
			if (raw.trim().toLowerCase() === "/quit") break;
			if (raw.trim()) await chatLine(raw.trim());
			if (process.exitCode !== 0) break;
			if (process.stdin.isTTY) lines.prompt();
		}
	} finally {
		lines.close();
	}
}
