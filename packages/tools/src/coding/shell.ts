import { defineTool, type ToolExecutionApi, type ToolExecutionResult } from "@tome/agent";
import { BACKGROUND_CONTEXT, type Context } from "@tome/kit/context";
import type { TruncationOptions } from "@tome/kit/output";
import { type Static, Type } from "typebox";
import { previewSize, textLimits } from "./text-limits.ts";
import { requireEnv } from "./require-environment.ts";

const bashSchema = Type.Object({
	command: Type.String({ description: "Script to run in Bash." }),
	timeout: Type.Optional(Type.Number({ description: "Optional time limit in seconds. Omit for no tool timeout." })),
});
const powershellSchema = Type.Object({
	command: Type.String({ description: "Script to run in PowerShell." }),
	timeout: Type.Optional(Type.Number({ description: "Optional time limit in seconds. Omit for no tool timeout." })),
});
const resultSchema = Type.Object({
	output: Type.String({ description: "Last part of the combined standard output and error streams." }),
	truncated: Type.Boolean({ description: "True if the start of the output is missing." }),
	outputDetached: Type.Optional(
		Type.Boolean({ description: "Capture ended while an output pipe remained open after exit." }),
	),
	fullOutputPath: Type.Optional(Type.String({ description: "Path to the captured log when saved." })),
	exitCode: Type.Number(),
});
export type BashToolInput = Static<typeof bashSchema>;
export type PowerShellToolInput = Static<typeof powershellSchema>;
type ShellStructuredOutput = Static<typeof resultSchema>;
export interface BashExecution {
	command: string;
	cwd: string;
	env: Record<string, string>;
	inheritEnv: boolean;
}
export type BashPrepare = (execution: BashExecution, api: ToolExecutionApi, context: Context) => void | Promise<void>;
export interface BashToolOptions extends TruncationOptions {
	commandPrefix?: string;
	prepare?: BashPrepare;
}
export interface PowerShellToolOptions extends BashToolOptions {
	programs?: readonly string[];
}

async function executeShell(
	args: BashToolInput,
	api: ToolExecutionApi,
	context: Context,
	options: BashToolOptions | undefined,
	limits: Required<TruncationOptions>,
	commands: (script: string) => readonly (string | readonly string[])[],
	envDefaults: Record<string, string> = {},
): Promise<ToolExecutionResult<never, ShellStructuredOutput>> {
	const { timeout } = args;
	if (timeout !== undefined) {
		if (!Number.isFinite(timeout) || timeout <= 0)
			throw new Error("Invalid timeout: must be a finite number of seconds");
		if (timeout > 2_147_483.647) throw new Error("Invalid timeout: maximum is 2147483.647 seconds");
	}
	context.abortSignal?.throwIfAborted();
	const env = requireEnv(api);
	const execution: BashExecution = {
		command: options?.commandPrefix ? `${options.commandPrefix}\n${args.command}` : args.command,
		cwd: env.cwd,
		env: envDefaults,
		inheritEnv: true,
	};
	await options?.prepare?.(execution, api, context);
	let result: Awaited<ReturnType<typeof env.exec>> | undefined;
	for (const command of commands(execution.command)) {
		context.abortSignal?.throwIfAborted();
		result = await env.exec(
			command,
			{
				...(execution.cwd !== env.cwd && { cwd: execution.cwd }),
				env: execution.env,
				inheritEnv: execution.inheritEnv,
				...(timeout === undefined ? {} : { timeout }),
				onOutput: (text, _context, info) => api.output(text, info.skipped),
				// An invalid raw UTF-8 byte can decode to a three-byte replacement character.
				spill: {
					afterBytes: Math.floor((api.outputWindow?.maxBytes ?? limits.maxBytes) / 3),
					afterLines: api.outputWindow?.maxLines ?? limits.maxLines,
				},
				...(api.outputWindow === undefined ? {} : { window: api.outputWindow }),
			},
			context,
		);
		if (result.ok || result.error.code !== "spawn_error") break;
	}
	if (result === undefined) throw new Error("No command to run");
	const retained = api.retainedOutput();
	let spill = result.ok ? result.value.spillPath : result.error.spillPath;
	if (!retained.truncated && spill !== undefined) {
		const cleanupContext = context.abortSignal?.aborted ? BACKGROUND_CONTEXT : context;
		const removed = await env.remove(spill, { force: true }, cleanupContext);
		if (removed.ok) spill = undefined;
		else
			api.diagnostic({
				severity: "warn",
				code: "output_cleanup_failed",
				message: `Could not remove unused output: ${removed.error.message}`,
			});
	}
	const detached = result.ok && result.value.outputDetached;
	if (spill !== undefined)
		api.diagnostic({
			severity: "info",
			code: "full_output",
			message: `${detached ? "Captured" : "Full"} output: ${spill}`,
		});
	if (!result.ok) {
		if (result.error.code === "aborted" && context.abortSignal?.aborted) throw result.error;
		if (result.error.code === "timeout")
			throw new Error(timeout === undefined ? "Command timed out" : `Command timed out after ${timeout} seconds`);
		if (result.error.code === "aborted") throw new Error("Command aborted");
		throw result.error;
	}
	const exitCode = result.value.exitCode;
	if (detached)
		api.diagnostic({
			severity: "warn",
			code: "output_detached",
			message: `Command exited with code ${exitCode}. An output pipe stayed open. Later output may be missing.`,
		});
	const structuredOutput: ShellStructuredOutput = {
		output: retained.text,
		truncated: retained.truncated,
		...(detached && { outputDetached: true }),
		...(spill === undefined ? {} : { fullOutputPath: spill }),
		exitCode,
	};
	return exitCode === 0
		? { structuredOutput }
		: {
				structuredOutput,
				isError: true,
				diagnostics: [{ severity: "error", code: "exit_code", message: `Command exited with code ${exitCode}` }],
			};
}

function description(shell: string, limits: Required<TruncationOptions>): string {
	return `Run ${shell} in the working folder. Set timeout in seconds if needed. The combined output shows the last ${limits.maxLines} lines, up to ${previewSize(limits.maxBytes)}. For longer output, check the temporary file for the complete log.`;
}
export function createBashTool(options?: BashToolOptions) {
	const limits = textLimits(options);
	return defineTool({
		name: "bash",
		description: description("bash", limits),
		parameters: bashSchema,
		structuredOutputSchema: resultSchema,
		outputLimits: { ...limits, retain: "tail" },
		execute: (args, api, context) => executeShell(args, api, context, options, limits, (script) => [script]),
	});
}
export function createPowerShellTool(options?: PowerShellToolOptions) {
	const programs = options?.programs ?? ["pwsh", "powershell"];
	const limits = textLimits(options);
	return defineTool({
		name: "powershell",
		description: description("PowerShell", limits),
		parameters: powershellSchema,
		structuredOutputSchema: resultSchema,
		outputLimits: { ...limits, retain: "tail" },
		execute: (args, api, context) =>
			executeShell(
				args,
				api,
				context,
				options,
				limits,
				(script) =>
					programs.map((program) => [
						program,
						"-NoProfile",
						"-NonInteractive",
						"-Command",
						`try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch { Write-Verbose 'Using the default console encoding.' }\n${script}`,
					]),
				{ POWERSHELL_TELEMETRY_OPTOUT: "1" },
			),
	});
}
