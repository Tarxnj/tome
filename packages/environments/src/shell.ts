import type { Context } from "@tome/spine/context";
import type { Result } from "./result.ts";

export type ExecutionErrorCode =
	"aborted" | "timeout" | "shell_unavailable" | "spawn_error" | "callback_error" | "unknown";
export class ExecutionError extends Error {
	public code: ExecutionErrorCode;
	public spillPath?: string;
	constructor(code: ExecutionErrorCode, message: string, cause?: Error) {
		super(message, cause === undefined ? undefined : { cause });
		this.name = "ExecutionError";
		this.code = code;
	}
}
export interface ShellSpillOptions {
	afterBytes: number;
	afterLines: number;
}
export interface ShellExecResult {
	exitCode: number;
	/** The command exited but an output pipe remained open when capture ended. */
	outputDetached?: true;
	spillPath?: string;
}
export interface ShellOutputWindow {
	maxBytes: number;
	maxLines: number;
	minIntervalMs: number;
	bytesPerSecond: number;
}
export interface ShellOutputSkip {
	bytes: number;
	newlines: number;
	endsWithNewline: boolean;
}
export interface ShellOutputInfo {
	stream: "stdout" | "stderr";
	skipped?: ShellOutputSkip;
}
export interface ShellExecOptions {
	cwd?: string;
	env?: Record<string, string>;
	inheritEnv?: boolean;
	timeout?: number;
	onOutput?: (text: string, context: Context, info: ShellOutputInfo) => void;
	spill?: ShellSpillOptions;
	window?: ShellOutputWindow;
}
export interface Shell {
	exec(
		command: string | readonly string[],
		options: ShellExecOptions | undefined,
		context: Context,
	): Promise<Result<ShellExecResult, ExecutionError>>;
	/** Terminate commands whose exec calls are pending; completed background descendants are caller-owned. */
	cleanup(context?: Context): Promise<void>;
}
