import { defineTool } from "@tome/agent";
import { OpenForwardSchema, readSchema } from "@tome/shared";
import { Type, type Static } from "typebox";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { hasGuestAccess } from "../../sharing/server/inherited-access.js";
import { requireWork } from "./machine-work.js";
import { portForwards } from "./port-forwards.js";

const strict = { additionalProperties: false };
const { port, name } = OpenForwardSchema.properties;
const parameters = Type.Union([
	Type.Object({ action: Type.Literal("list") }, strict),
	Type.Object(
		{
			action: Type.Literal("open"),
			port,
			name,
		},
		strict,
	),
	Type.Object({ action: Type.Literal("close"), port }, strict),
]);

type PortRequest = { channel: string; conversation: number; machine: string; input: Static<typeof parameters> };
export type RequestPort = (request: PortRequest, signal: AbortSignal) => Promise<string>;

export function remotePortTool(host: ExtensionHost) {
	return defineTool({
		name: "remote_port",
		replay: "unsafe",
		description:
			"List, open or close this private chat's SSH forwards for Preview. Use the remote port. Only this computer can reach the local address. Opening or closing requires confirmation.",
		parameters,
		async execute(input, api) {
			const { agent, ctx } = await host.resolveToolContext(api);
			if (
				!agent?.projectMachine ||
				!host.requestPort ||
				ctx.depth ||
				ctx.readOnly ||
				ctx.startedBy !== "user" ||
				(ctx.allowedTools && !ctx.allowedTools.includes("remote_command"))
			)
				throw new Error("Use a private SSH project chat with remote commands enabled.");
			const text = await host.requestPort(
				{ channel: ctx.channelId, conversation: Number(api.conversationId), machine: agent.projectMachine, input },
				api.signal,
			);
			return { output: [{ type: "text", text }] };
		},
	});
}

export async function requirePortAccess(db: TomeDb, channel: string, machine: string, conversation?: number) {
	const chat = await db.getChannel(channel);
	const agent = chat && (await db.getAgent(chat.agentId, channel));
	if (
		chat?.startedBy !== "user" ||
		(conversation !== undefined && chat.runtimeConversationId !== conversation) ||
		!agent ||
		agent.paused ||
		agent.hidden ||
		agent.kind !== "project" ||
		!machine ||
		agent.projectMachine !== machine ||
		!agent.enabledTools.includes("remote_command") ||
		!agent.enabledTools.includes("remote_port") ||
		(await hasGuestAccess(db.sqlite, channel))
	)
		throw new Error("Use a private SSH project chat with remote commands and forwarding enabled.");
	await requireWork(db, agent.id, machine);
}

export function agentPorts(db: TomeDb): RequestPort {
	return async ({ channel, conversation, machine, input }, signal) => {
		const request = readSchema(parameters, input);
		const ports = portForwards(db);
		if (!ports) throw new Error("SSH forwarding is disabled.");
		const checkAccess = async () => {
			signal.throwIfAborted();
			await requirePortAccess(db, channel, machine, conversation);
			signal.throwIfAborted();
		};
		await checkAccess();
		const target = db.ssh.targets().get(machine);
		if (!target) throw new Error("Unknown machine.");
		if (request.action === "open") {
			const { forward, reused } = await ports.open(target, machine, request.port, request.name, channel);
			try {
				await checkAccess();
				if (ports.get(forward.port) !== forward) throw new Error("This forward has closed.");
				return `Remote port ${forward.remote} on ${machine} is available in Preview on local port ${forward.port}.`;
			} catch (error) {
				if (!reused) forward.close();
				throw error;
			}
		}
		const active = ports.list().filter((f) => f.channel === channel && f.machine === machine);
		if (request.action === "list")
			return JSON.stringify(active.map(({ name, remote, port }) => ({ name, remote, local: port })));
		const forward = active.find((f) => f.remote === request.port);
		if (!forward) return "No matching forward in this chat.";
		forward.close();
		return `Closed the forward for remote port ${forward.remote}.`;
	};
}
