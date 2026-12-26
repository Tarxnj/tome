import { relative } from "node:path";
import type { ExecutionEnv } from "@tome/environments";
import { createWriteTool } from "@tome/tools";
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { AgentContextState } from "../../../src/agent-context.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { readWorkspaceText } from "./read-text.js";

const limit = 128 * 1024;

export function workspaceWriteTool(db: TomeDb) {
	const tool = createWriteTool();
	const execute: typeof tool.execute = async (args, api, context) => {
		const env = api.env;
		if (!env || env.id.startsWith("ssh:") || Buffer.byteLength(args.content) > limit || args.content.includes("\0"))
			return tool.execute(args, api, context);
		const { agentId, channelId, allowedTools } = await api.readState(AgentContextState);
		if (allowedTools && !allowedTools.includes("read")) return tool.execute(args, api, context);
		const agent = agentId ? await db.getAgent(agentId, channelId) : undefined;
		if (!agent) return tool.execute(args, api, context);
		let change: { path: string; patch: string } | undefined;
		// Observe the prior text inside the file mutation queue, without changing the shared environment.
		const write: ExecutionEnv["writeFile"] = async (path, content, ctx) => {
			const previous = await readWorkspaceText(db, agent, channelId, path, limit);
			if (previous !== undefined && previous !== content && typeof content === "string") {
				const name = relative(agent.workspaceDir, path);
				const patch = createTwoFilesPatch(
					previous === null ? "/dev/null" : name,
					name,
					previous ?? "",
					content,
					undefined,
					undefined,
					{ context: 4, headerOptions: FILE_HEADERS_ONLY, maxEditLength: 4000, timeout: 40 },
				);
				if (patch) change = { path: name, patch };
			}
			return env.writeFile(path, content, ctx);
		};
		const scoped = new Proxy(env, {
			get(target, key): unknown {
				if (key === "writeFile") return write;
				const member: unknown = Reflect.get(target, key);
				return typeof member === "function" ? member.bind(target) : member;
			},
		});
		const result = await tool.execute(args, { ...api, env: scoped }, context);
		if (result.kind || result.isError || !change) return result;
		return { ...result, details: change };
	};
	return { ...tool, execute };
}
