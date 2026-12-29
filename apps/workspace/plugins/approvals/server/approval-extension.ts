import { toolActivity } from "./tool-activity.js";
import { defineExtension } from "@tome/agent";
import { readSchema } from "@tome/shared";
import { Type, type Static } from "typebox";
import type { AgentExtension } from "../../../src/extensions/agent-extension.js";
import { evaluateBeforeTool, type ApprovalHost } from "./approval-gate.js";

const Decision = Type.Object(
	{ kind: Type.Enum(["ask", "deny"]), reason: Type.String({ trim: true, minLength: 1 }) },
	{ additionalProperties: false },
);
type Decision = Static<typeof Decision>;
type ApprovalRequest = {
	readonly tool: string;
	readonly args: Readonly<Record<string, unknown>>;
	readonly agentId: string;
	readonly channelId: string;
	readonly machine?: string;
};
/** Inspect a proposed tool call. Return a decision or leave it to the next policy. */
export type ApprovalPolicy = (request: ApprovalRequest) => Decision | undefined | Promise<Decision | undefined>;

export function extensionPolicies(extensions: readonly AgentExtension[]): ApprovalPolicy {
	const policies = extensions.flatMap(({ name, approvalPolicy }) => {
		if (approvalPolicy === undefined) return [];
		if (typeof approvalPolicy !== "function") throw new Error(`Invalid approval policy in ${name}`);
		return [{ name, approvalPolicy }];
	});
	return async (request) => {
		let prompt: Decision | undefined;
		for (const { name, approvalPolicy } of policies) {
			const result = await approvalPolicy(structuredClone(request));
			if (result === undefined) continue;
			const { kind, reason } = readSchema(Decision, result);
			const decision = { kind, reason: `${name}: ${reason}` };
			if (kind === "deny") return decision;
			prompt ??= decision;
		}
		return prompt;
	};
}

export function approvalExtension(host: ApprovalHost, extensions: readonly AgentExtension[]) {
	const review = extensionPolicies(extensions);
	return defineExtension({
		name: "tome-approvals",
		hooks: { beforeTool: (call, api) => evaluateBeforeTool(host, call, api, review), afterTool: toolActivity(host) },
	});
}
