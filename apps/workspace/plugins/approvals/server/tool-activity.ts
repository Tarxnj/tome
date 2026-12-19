import type { AgentHooks } from "@tome/agent";
import { readToolName, toolDetailSummary } from "@tome/shared";
import { extractTextFromToolOutput } from "../../chat/server/transcript.js";
import type { ApprovalHost } from "./approval-gate.js";

export function toolActivity(host: ApprovalHost): NonNullable<AgentHooks["afterTool"]> {
	return async (call, result, api) => {
		const { ctx, agent } = await host.resolveToolContext(api);
		const args = call.arguments ?? {};
		const subject = toolDetailSummary(call.name, args) || call.name;
		const outputText =
			extractTextFromToolOutput(result.output) ||
			(result.structuredOutput && typeof result.structuredOutput === "object" && "output" in result.structuredOutput
				? String(result.structuredOutput.output ?? "")
				: "");

		const blockedDiag = result.diagnostics?.find((d) => d.code === "blocked");
		if (blockedDiag) {
			if (!call.name.startsWith("computer_") && ctx.agentId) {
				host.computer.recordActivity({
					agentId: ctx.agentId,
					channelId: ctx.channelId || null,
					kind: call.name === "bash" ? "command" : "write_file",
					step: readToolName(call.name).label,
					subject,
					output: blockedDiag.message,
					refused: true,
				});
			}
			return result;
		}

		const value = result.structuredOutput;
		const exitCode =
			value && typeof value === "object" && "exitCode" in value && typeof value.exitCode === "number"
				? value.exitCode
				: undefined;
		if (!call.name.startsWith("computer_") && ctx.agentId) {
			const kind =
				call.name === "bash"
					? "command"
					: call.name === "read" || call.name === "grep"
						? "read_file"
						: call.name === "write" || call.name === "edit"
							? "write_file"
							: call.name === "send_file"
								? "send_file"
								: "list_files";
			host.computer.recordActivity({
				agentId: ctx.agentId,
				channelId: ctx.channelId || null,
				kind,
				step: readToolName(call.name).label,
				subject,
				output: outputText.slice(0, 4000),
				...(exitCode !== undefined ? { exitCode } : {}),
				failed: Boolean(result.isError),
			});
		}

		await host.db.recordAudit({
			agentId: agent?.id ?? null,
			agentName: agent?.name ?? null,
			channelId: ctx.channelId || null,
			startedBy: ctx.startedBy,
			action: readToolName(call.name).label,
			toolName: call.name,
			subject,
			outcome: result.isError ? "did-not-happen" : "allowed",
			decision: result.isError ? "Returned error" : "Completed",
		});
		if (call.name === "bash" && !call.parent && exitCode !== undefined) {
			const details = result.details;
			return {
				...result,
				details: {
					...(details && typeof details === "object" && !Array.isArray(details) ? details : {}),
					exitCode,
				},
			};
		}
		return result;
	};
}
