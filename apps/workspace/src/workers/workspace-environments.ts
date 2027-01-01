import { mkdirSync } from "node:fs";
import { conversationId, type SqliteConversationStore, type ToolExecutionApi, type HookApi } from "@tome/agent";
import { NodeExecutionEnv, type ExecutionEnv } from "@tome/environments";
import type { Agent } from "@tome/shared";
import { onMachine, WorkspaceUnavailable } from "../../plugins/execution/server/remote-workspace.js";
import { requireWork } from "../../plugins/execution/server/machine-work.js";
import { previewWrites, type SettleWrite } from "../../plugins/preview/server/preview-saves.js";
import { AgentContextState, type AgentContextValue, type ResolvedToolContext } from "../agent-context.js";
import type { TomeDb } from "../storage/database.js";
import { closeInOrder } from "../shutdown.js";
import { scrubbedChildEnv, sha256Hex } from "../security.js";
import { chatFolder, IsolatedEnvironment } from "./workspace-isolation.js";

export function createWorkspaceEnvironments(
	db: TomeDb,
	options: {
		store(): SqliteConversationStore;
		machinesEnabled(): boolean;
		settleWrite(): SettleWrite | undefined;
	},
) {
	const envs = new Map<string, ExecutionEnv>();
	async function remoteMachine(agent: Agent, id?: number, caller: "agent" | "owner" = "agent") {
		const state =
			id === undefined
				? undefined
				: await options.store().getState<AgentContextValue>(conversationId(id), AgentContextState.namespace);
		const machine = state?.machine || agent.projectMachine;
		if (!machine) return;
		if (caller === "agent") await requireWork(db, agent.id, machine);
		const target = options.machinesEnabled() && db.ssh.targets().get(machine);
		if (!target) throw new WorkspaceUnavailable("Assigned machine is unavailable.");
		const cwd = db.ssh.root(machine);
		if (!cwd) return { env: undefined };
		const entry = db.ssh.managed(machine);
		const key = JSON.stringify([machine, cwd, entry?.id]);
		let env = envs.get(key);
		if (!env) {
			env = target.environment(cwd);
			envs.set(key, env);
			if (entry) target.signal?.addEventListener("abort", () => envs.delete(key), { once: true });
		}
		return { env, target };
	}

	async function remoteWorkspace(agent: Agent, chatId: string) {
		if (db.isolateWorkspaces) return;
		const chat = chatId ? await db.getChannel(chatId) : undefined;
		if (chatId && chat?.agentId !== agent.id) throw new Error("Conversation not found.");
		const remote = await remoteMachine(agent, chat?.runtimeConversationId, "owner");
		if (!remote) return;
		if (!remote.env) throw new WorkspaceUnavailable("This machine has no configured workspace folder.");
		const session = JSON.stringify([
			chatId,
			remote.env.id,
			remote.env.cwd,
			db.ssh.managed(remote.env.id.slice(4))?.id,
		]);
		const tmux =
			chat && remote.env.cwd.startsWith("/") && process.env.TOME_REMOTE_TMUX === "1"
				? { tmuxSession: `tome_app_${sha256Hex(JSON.stringify([db.dataDir, session])).slice(0, 32)}` }
				: undefined;
		const { env, target } = remote;
		return { env, attach: () => target.prepareTerminal(env.cwd, tmux), session };
	}

	function local(workspaceDir: string): ExecutionEnv {
		mkdirSync(workspaceDir, { recursive: true });
		let env = envs.get(workspaceDir);
		if (!env) {
			const ExecutionEnv = db.isolateWorkspaces ? IsolatedEnvironment : NodeExecutionEnv;
			env = new ExecutionEnv({
				cwd: workspaceDir,
				shellEnv: scrubbedChildEnv(),
			});
			env.writeFile = previewWrites(env.writeFile.bind(env), options.settleWrite);
			envs.set(workspaceDir, env);
		}
		return env;
	}

	async function resolveToolContext(api: ToolExecutionApi | HookApi): Promise<ResolvedToolContext> {
		const ctx = await api.readState(AgentContextState);
		const profile = ctx.agentId ? await db.getAgent(ctx.agentId, ctx.channelId) : undefined;
		if (!profile && (ctx.agentId || db.isolateWorkspaces)) throw new Error("The assigned workspace is unavailable.");
		const localWorkspaceDir = profile?.workspaceDir || (await db.getSettings()).defaultWorkspaceDir;
		const agent = profile ? onMachine(db, profile, ctx.machine) : undefined;
		return { ctx, agent, localWorkspaceDir, workspaceDir: agent?.workspaceDir || localWorkspaceDir };
	}

	async function forConversation(id: number, workerId: number | undefined) {
		const ch = await db.getChannelByRuntimeId(id);
		if (db.isolateWorkspaces) {
			if (!ch || workerId !== ch.runtimeConversationId)
				throw new Error("Private work requires an assigned conversation.");
			return local(chatFolder(db.workspacesDir, ch.runtimeConversationId));
		}
		const agent = ch ? await db.getAgent(ch.agentId, ch.id) : undefined;
		if (agent) {
			const remote = await remoteMachine(agent, id);
			if (remote) return remote.env;
		}
		const settings = await db.getSettings();
		const workspaceDir = agent?.workspaceDir || settings.defaultWorkspaceDir;
		return local(workspaceDir);
	}
	async function release(workspaceDir: string, agentId: string) {
		if (!envs.has(workspaceDir)) return;
		const agents = await db.listAgents(true);
		if (agents.some((other) => other.id !== agentId && other.workspaceDir === workspaceDir)) return;
		const env = envs.get(workspaceDir);
		if (!env) return;
		await env.cleanup();
		envs.delete(workspaceDir);
	}

	async function close() {
		try {
			await closeInOrder(Array.from(envs.values(), (env) => () => env.cleanup()));
		} finally {
			envs.clear();
		}
	}
	return {
		remoteWorkspace,
		resolveToolContext,
		forConversation,
		release,
		close,
		remoteAgent: async (agent: Agent, id: number) => (await remoteMachine(agent, id))?.env,
	};
}
