import type { Context } from "@tome/spine/context";
import type { ActivityContext } from "@tome/core/engine";
import { randomUUID } from "@tome/spine/platform";
import type { ConversationStore } from "../store/conversation-store.ts";
import type { ToolRegistration } from "./tool-execution.ts";

type Scope = "tool" | "nested-exec";
type ExecutionStart = boolean | string | { replay: "safe"; reclaims: number; roundKeys?: true };

type Claim =
	| { tool: ToolRegistration; legacyNestedKeys?: true }
	| { code: "tool_unavailable" }
	| { code: "interrupted" }
	| { code: "restart_limit"; baseMessage: string };

export async function toolStepStarted(
	store: ConversationStore,
	scope: Scope,
	runId: string,
	stepKey: string,
	context: Context,
): Promise<boolean> {
	const key = `${runId}:${stepKey}`;
	return (
		(await store.getMemo(`${scope}-started:${key}`, context)) !== undefined ||
		(await store.getMemo(`${scope}-recovery:${key}`, context)) !== undefined
	);
}

/** One atomic claim per execution round, even if a replacement worker loads a different tool definition. */
export async function claimToolStep(
	store: ConversationStore,
	scope: Scope,
	{ runId, stepKey, recovery }: ActivityContext,
	tool: ToolRegistration | undefined,
	context: Context,
): Promise<Claim> {
	if (!tool) {
		const started = await toolStepStarted(store, scope, runId, stepKey, context);
		return started ? { code: "interrupted" } : { code: "tool_unavailable" };
	}
	const key = `${runId}:${stepKey}`;
	const safe = tool.replay === "safe";
	const nestedWake = scope === "nested-exec" && stepKey !== "exec:0";
	// Older safe calls recorded their starting count separately. Preserve their budget across an upgrade.
	const prior =
		safe && !recovery?.reclaims && !nestedWake
			? undefined
			: await store.getMemo<{ reclaims: number }>(`${scope}-recovery:${key}`, context);
	if (prior && !safe) return { code: "interrupted" };
	const claim: ExecutionStart = safe
		? {
				replay: "safe",
				reclaims: prior?.reclaims ?? recovery?.reclaims ?? 0,
				...(nestedWake && !prior ? { roundKeys: true } : {}),
			}
		: randomUUID();
	const start = await store.putMemo<ExecutionStart>(`${scope}-started:${key}`, claim, { ifAbsent: true }, context);
	if (!safe) return start === claim ? { tool } : { code: "interrupted" };
	if (!start || typeof start !== "object" || start.replay !== "safe") return { code: "interrupted" };
	if (!Number.isSafeInteger(start.reclaims) || start.reclaims < 0)
		throw new TypeError("Invalid saved tool reclaim count");
	if (start.roundKeys !== undefined && start.roundKeys !== true) throw new TypeError("Invalid saved tool key policy");
	if (recovery && Number.isFinite(recovery.maxReclaims)) {
		const interruptions = recovery.reclaims - start.reclaims;
		if (interruptions > 0 && interruptions >= recovery.maxReclaims) {
			return {
				code: "restart_limit",
				baseMessage: `Tool ${tool.name} was interrupted ${interruptions} times without a committed result. It will not run again`,
			};
		}
	}
	// An older worker may already have committed a write under the pre-wake key.
	if (nestedWake && start.roundKeys === undefined) return { tool, legacyNestedKeys: true };
	return { tool };
}
