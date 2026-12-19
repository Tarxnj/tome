import type { Context } from "@tome/core/context";
import type { ActivityContext } from "@tome/core/engine";
import { randomUUID } from "@tome/core/host";
import type { ConversationStore } from "../store/conversation-store.ts";
import type { ToolRegistration } from "./tool-execution.ts";

type ExecutionStart = boolean | string | { replay: "safe"; reclaims: number };

/** One atomic claim per execution round, even if a replacement worker loads a different tool definition. */
export async function claimToolStep(
	store: ConversationStore,
	scope: "tool" | "nested-exec",
	{ runId, stepKey, recovery }: ActivityContext,
	tool: Pick<ToolRegistration, "name" | "replay">,
	context: Context,
): Promise<"run" | "interrupted" | { limit: string }> {
	const key = `${runId}:${stepKey}`;
	const safe = tool.replay === "safe";
	// Older safe calls recorded their starting count separately. Preserve their budget across an upgrade.
	const prior =
		safe && !recovery?.reclaims
			? undefined
			: await store.getMemo<{ reclaims: number }>(`${scope}-recovery:${key}`, context);
	if (prior && !safe) return "interrupted";
	const claim: ExecutionStart = safe
		? { replay: "safe", reclaims: prior?.reclaims ?? recovery?.reclaims ?? 0 }
		: randomUUID();
	const start = await store.putMemo<ExecutionStart>(`${scope}-started:${key}`, claim, { ifAbsent: true }, context);
	if (!safe) return start === claim ? "run" : "interrupted";
	if (typeof start !== "object" || start.replay !== "safe") return "interrupted";
	if (recovery && Number.isFinite(recovery.maxReclaims)) {
		const interruptions = recovery.reclaims - start.reclaims;
		if (interruptions > 0 && interruptions >= recovery.maxReclaims) {
			return {
				limit: `Tool ${tool.name} was interrupted ${interruptions} times without a committed result; it is not run again`,
			};
		}
	}
	return "run";
}
