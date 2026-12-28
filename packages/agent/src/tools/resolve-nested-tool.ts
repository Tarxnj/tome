import { raceWithAbort } from "@tome/spine/platform";
import type { Context } from "@tome/spine/context";
import type { ActivityHost } from "../runtime/activity-host.ts";
import type { ConversationId } from "../conversations/record-ids.ts";
import type { NestedToolInput } from "../execution/workflow-steps.ts";
import { readToolRecord } from "./tool-receipts.ts";
import type { ToolRegistration } from "./tool-execution.ts";
import { toolNamespaces } from "./namespaces.ts";

function matchMember(tools: readonly ToolRegistration[], namespace: string, name: string) {
	const qualified = `${namespace}__${name}`;
	const exact = tools.find((tool) => tool.name === name) ?? tools.find((tool) => tool.name === qualified);
	if (exact) return exact;
	const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
	const member = normalized(name);
	if (!member) return;
	const full = normalized(qualified);
	const matches = tools.filter((tool) => {
		const candidate = normalized(tool.name);
		return candidate === member || candidate === full;
	});
	return matches.length === 1 ? matches[0] : undefined;
}

export async function resolveNestedTool(
	host: ActivityHost,
	conversationId: ConversationId,
	context: Context,
	name: string,
	namespace: string | undefined,
	pinnedName: string | undefined,
	waitKey?: string,
) {
	let deadline: number | undefined;
	for (;;) {
		context.abortSignal?.throwIfAborted();
		const token = host.gateRegistryToken?.();
		const observed = token ?? host.registry.snapshot();
		const agent = await host.resolveAgent(conversationId, context);
		if (namespace === undefined) return { agent, token, tool: agent.callable.find((t) => t.name === name) };
		const { byTool, declared } = toolNamespaces(agent.extensions);
		const members = agent.callable.filter((tool) => byTool.get(tool.name)?.name === namespace);
		const tool =
			pinnedName === undefined ? matchMember(members, namespace, name) : members.find((t) => t.name === pinnedName);
		const pending = declared.get(namespace)?.pending;
		if (tool || !pending || pinnedName !== undefined || waitKey === undefined) return { agent, token, tool };
		deadline ??= await host.store.putMemo(waitKey, host.now() + 60_000, { ifAbsent: true }, context);
		const remaining = deadline - host.now();
		if (remaining <= 0) return { agent, token, tool, connecting: true };
		const changed = Promise.withResolvers<boolean>();
		const unsubscribe = host.registry.subscribe(() => changed.resolve(true));
		const timer = setTimeout(() => changed.resolve(false), remaining);
		try {
			// A reload during the asynchronous lookup must also wake this call.
			if (observed !== (host.gateRegistryToken?.() ?? host.registry.snapshot())) continue;
			if (!(await raceWithAbort(changed.promise, context.abortSignal)))
				return { agent, token, tool, connecting: true };
		} finally {
			clearTimeout(timer);
			unsubscribe();
		}
	}
}

export async function resolveChildTool(
	host: ActivityHost,
	conversationId: ConversationId,
	input: NestedToolInput,
	context: Context,
) {
	let namespace = input.namespace;
	// Older children only stored the namespace in their parent's intent.
	if (namespace === undefined) {
		const suffix = `/${encodeURIComponent(input.progressCallId)}`;
		if (input.memoStepKey.endsWith(suffix)) {
			const parent = input.memoStepKey.slice(0, -suffix.length);
			const key = `nested-started:${input.memoRunId}:${parent}:${input.progressCallId}`;
			namespace = readToolRecord("intent", await host.store.getMemo(key, context))?.namespace;
		}
	}
	const { name } = input.call;
	return resolveNestedTool(host, conversationId, context, name, namespace ?? undefined, name);
}
