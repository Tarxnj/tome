import { spawn, type ChildProcess, type ChildProcessByStdio } from "node:child_process";
import { createWriteStream, type WriteStream } from "node:fs";
import { access } from "node:fs/promises";
import { constants } from "node:os";
import { win32 } from "node:path";
import type { Readable, Writable } from "node:stream";
import { finished } from "node:stream/promises";
import type { Context } from "@tome/kit/context";
import { countByteNewlines, LiveOutputWindow } from "./command-window.ts";
import { terminate } from "./process-tree.ts";
import { StreamDecoder } from "../text-decoder.ts";
import {
	err,
	ExecutionError,
	ok,
	toError,
	type FileError,
	type Result,
	type ShellExecOptions,
	type ShellExecResult,
	type ShellOutputSkip,
} from "../execution-env.ts";

interface CommandHost {
	cwd(): string;
	shellPath?: string;
	shellEnv?: NodeJS.ProcessEnv;
	resolve(path: string): string;
	createTempFile(options: { prefix?: string; suffix?: string }, context: Context): Promise<Result<string, FileError>>;
	processes: Set<ChildProcess>;
	isCleanedUp?: () => boolean;
}

const PIPE_IDLE_MS = 100;
const MAX_DRAIN_MS = 1000;
const SPILL_BUFFER_BYTES = 1024 * 1024;
const COMMAND_ENV = "TOME_BASH_COMMAND";
const ENV_RUNNER = `: "\${${COMMAND_ENV}?tome: the command was not passed in ${COMMAND_ENV}}"; eval -- "unset ${COMMAND_ENV}; $${COMMAND_ENV}"`;

async function available(path: string): Promise<boolean> {
	try {
		await access(path);
		return true;
	} catch {
		return false;
	}
}

export function isLegacyWslBashPath(path: string): boolean {
	const candidate = win32.normalize(path).toLowerCase();
	const root = process.env.SystemRoot;
	if (!root) return /^[a-z]:\\windows\\(?:system32|sysnative)\\bash\.exe$/.test(candidate);
	if (!/^[a-z]:[\\/]/i.test(root)) return false;
	for (const directory of ["System32", "Sysnative"]) {
		if (candidate === win32.join(root, directory, "bash.exe").toLowerCase()) return true;
	}
	return false;
}

async function commandOutput(executable: string, args: string[]): Promise<string | undefined> {
	return new Promise<string | undefined>((resolve) => {
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn(executable, args, {
				stdio: ["ignore", "pipe", "ignore"],
				windowsHide: true,
			});
		} catch {
			resolve(undefined);
			return;
		}
		let output = "";
		const timer = setTimeout(() => terminate(child), 5000);
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (text: string) => {
			output += text;
		});
		child.on("error", () => {
			clearTimeout(timer);
			resolve(undefined);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve(code === 0 ? output.trim() || undefined : undefined);
		});
	});
}

async function findExecutable(name: string): Promise<string | undefined> {
	const output = await commandOutput(process.platform === "win32" ? "where" : "which", [name]);
	const path = output?.split(/\r?\n/)[0];
	return path && (await available(path)) ? path : undefined;
}

async function locateShell(override: string | undefined): Promise<Result<string, ExecutionError>> {
	if (override)
		return (await available(override))
			? ok(override)
			: err(new ExecutionError("shell_unavailable", `Custom shell path not found: ${override}`));
	const candidates =
		process.platform === "win32"
			? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
					.filter((path): path is string => Boolean(path))
					.map((path) => `${path}\\Git\\bin\\bash.exe`)
			: ["/bin/bash"];
	for (const path of candidates) if (await available(path)) return ok(path);
	if (process.platform === "win32") {
		const git = await findExecutable("git.exe");
		if (git) {
			const output = await commandOutput(git, ["var", "GIT_SHELL_PATH"]);
			const shell = win32.normalize(output ?? "");
			const suffix = "\\usr\\bin\\sh.exe";
			if (shell.toLowerCase().endsWith(suffix)) {
				const launcher = win32.join(shell.slice(0, -suffix.length), "bin", "bash.exe");
				if (await available(launcher)) return ok(launcher);
			}
		}
	}
	const located = await findExecutable(process.platform === "win32" ? "bash.exe" : "bash");
	if (located !== undefined) return ok(located);
	if (process.platform !== "win32") return ok("sh");
	return err(
		new ExecutionError(
			"shell_unavailable",
			`No bash shell found. Options:\n  1. Install Git for Windows: https://git-scm.com/download/win\n  2. Add your bash to PATH (Cygwin, MSYS2, etc.)\n  3. Configure an explicit shellPath\n\nSearched Git Bash in:\n${candidates.map((path) => `  ${path}`).join("\n")}\n  the Git for Windows installation of git.exe on PATH`,
		),
	);
}

export async function runCommand(
	host: CommandHost,
	command: string | readonly string[],
	options: ShellExecOptions | undefined,
	context: Context,
): Promise<Result<ShellExecResult, ExecutionError>> {
	if (context.abortSignal?.aborted || host.isCleanedUp?.()) return err(new ExecutionError("aborted", "aborted"));
	const timeout = options?.timeout;
	if (timeout !== undefined && (!Number.isFinite(timeout) || timeout <= 0))
		return err(new ExecutionError("timeout", "Invalid timeout: must be a finite number of seconds"));
	if (timeout !== undefined && timeout * 1000 > 2147483647)
		return err(new ExecutionError("timeout", "Invalid timeout: maximum is 2147483.647 seconds"));
	const cwd = options?.cwd ? host.resolve(options.cwd) : host.cwd();
	let executable: string;
	let args: string[];
	let stdinCommand: string | undefined;
	let envCommand: string | undefined;
	if (typeof command === "string") {
		const shell = await locateShell(host.shellPath);
		if (!shell.ok) return shell;
		executable = shell.value;
		if (isLegacyWslBashPath(shell.value)) {
			args = ["-s"];
			stdinCommand = command;
		} else if (
			process.platform === "win32" &&
			/^(?:bash|bash\.exe)$/i.test(win32.basename(shell.value)) &&
			!win32.normalize(shell.value).toLowerCase().split("\\").includes("windowsapps")
		) {
			// Windows Bash can truncate large argv values; the environment carries the whole command.
			args = ["-c", ENV_RUNNER];
			envCommand = command;
		} else args = ["-c", command];
	} else {
		if (command[0] === undefined) return err(new ExecutionError("spawn_error", "Empty argv: no program to run"));
		executable = command[0];
		args = command.slice(1);
	}
	try {
		await access(cwd);
	} catch (error) {
		return err(
			new ExecutionError(
				"spawn_error",
				`Working directory does not exist: ${cwd}\nCannot execute bash commands.`,
				toError(error),
			),
		);
	}
	if (context.abortSignal?.aborted || host.isCleanedUp?.()) return err(new ExecutionError("aborted", "aborted"));
	const env =
		options?.inheritEnv === false ? { ...options.env } : { ...process.env, ...host.shellEnv, ...options?.env };
	if (envCommand !== undefined) env[COMMAND_ENV] = envCommand;
	return new Promise((resolve) => {
		let child: ChildProcessByStdio<Writable | null, Readable, Readable>;
		try {
			const spawnOptions = {
				cwd,
				env,
				detached: process.platform !== "win32",
				windowsHide: true,
			};
			child =
				stdinCommand === undefined
					? spawn(executable, args, { ...spawnOptions, stdio: ["ignore", "pipe", "pipe"] })
					: spawn(executable, args, { ...spawnOptions, stdio: "pipe" });
		} catch (error) {
			resolve(err(new ExecutionError("spawn_error", toError(error).message, toError(error))));
			return;
		}
		host.processes.add(child);
		let settled = false;
		let finishing = false;
		let exited = false;
		let code = 0;
		let timedOut = false;
		let callbackError: Error | undefined;
		let outputError: Error | undefined;
		let processError: Error | undefined;
		let spillPath: string | undefined;
		let spill: WriteStream | undefined;
		let prefix: Buffer[] = [];
		let bytes = 0;
		let newlines = 0;
		let pendingBytes = 0;
		let queue = Promise.resolve();
		let idleTimer: ReturnType<typeof setTimeout> | undefined;
		let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
		const decoders = { stdout: new StreamDecoder(), stderr: new StreamDecoder() };
		const signal = context.abortSignal;
		const abort = () => terminate(child);
		const pause = () => {
			child.stdout.pause();
			child.stderr.pause();
		};
		const resume = () => {
			if (!settled && !finishing && (!pendingBytes || (exited && pendingBytes < SPILL_BUFFER_BYTES))) {
				child.stdout.resume();
				child.stderr.resume();
			}
		};
		let outputWindow: LiveOutputWindow | undefined;
		const deliver = (text: string, stream: "stdout" | "stderr", skipped?: ShellOutputSkip) => {
			if ((!text && skipped === undefined) || callbackError !== undefined || settled) return;
			try {
				options?.onOutput?.(text, context, skipped === undefined ? { stream } : { stream, skipped });
			} catch (error) {
				callbackError = toError(error);
				outputWindow?.stop();
				terminate(child);
			}
		};
		if (options?.window !== undefined && options?.onOutput !== undefined) {
			outputWindow = new LiveOutputWindow(options.window, deliver);
		}
		const failOutput = (error: unknown) => {
			if (outputError) return;
			outputError = spill?.errored ?? toError(error);
			terminate(child);
		};
		const write = async (stream: WriteStream, chunk: Buffer) => {
			if (outputError) return;
			if (stream.errored) throw stream.errored;
			await new Promise<void>((accept, reject) => {
				stream.write(chunk, (error) => (error ? reject(error) : accept()));
			});
		};
		const retain = async (chunk: Buffer) => {
			const limits = options?.spill;
			if (!limits || outputError || host.isCleanedUp?.()) return;
			if (spill) return write(spill, chunk);
			bytes += chunk.length;
			newlines += countByteNewlines(chunk);
			prefix.push(chunk);
			if (bytes <= limits.afterBytes && newlines + (chunk.at(-1) === 10 ? 0 : 1) <= limits.afterLines) return;
			const created = await host.createTempFile({ prefix: "tome-output-", suffix: ".log" }, context);
			if (host.isCleanedUp?.()) return;
			if (!created.ok) throw created.error;
			spillPath = created.value;
			spill = createWriteStream(spillPath, { flags: "a", highWaterMark: SPILL_BUFFER_BYTES });
			spill.on("error", failOutput);
			for (const part of prefix) await write(spill, part);
			prefix = [];
		};
		const finish = async (outputDetached = false) => {
			if (settled || finishing) return;
			finishing = true;
			if (idleTimer !== undefined) {
				clearTimeout(idleTimer);
				idleTimer = undefined;
			}
			if (timeoutTimer !== undefined) {
				clearTimeout(timeoutTimer);
				timeoutTimer = undefined;
			}
			signal?.removeEventListener("abort", abort);
			if (exited || child.pid === undefined) host.processes.delete(child);
			else {
				child.once("exit", () => host.processes.delete(child));
				child.stdin?.destroy();
				child.unref();
			}
			await queue;
			child.stdout.destroy();
			child.stderr.destroy();
			if (outputWindow !== undefined) {
				outputWindow.push(decoders.stdout.decode(), "stdout", false);
				outputWindow.push(decoders.stderr.decode(), "stderr", false);
				outputWindow.finish();
			} else {
				deliver(decoders.stdout.decode(), "stdout");
				deliver(decoders.stderr.decode(), "stderr");
			}
			if (spill) {
				if (!spill.destroyed) spill.end();
				await finished(spill, { cleanup: true }).catch(failOutput);
			}
			settled = true;
			if (outputError || host.isCleanedUp?.()) spillPath = undefined;
			let failure: ExecutionError | undefined;
			if (callbackError) failure = new ExecutionError("callback_error", callbackError.message, callbackError);
			else if (timedOut) failure = new ExecutionError("timeout", `timeout:${timeout}`);
			else if (signal?.aborted) failure = new ExecutionError("aborted", "aborted");
			else if (processError)
				failure = new ExecutionError(
					child.pid === undefined ? "spawn_error" : "unknown",
					processError.message,
					processError,
				);
			else if (outputError)
				failure = new ExecutionError(
					"unknown",
					`Failed to preserve complete shell output: ${outputError.message}`,
					outputError,
				);
			if (failure) {
				if (spillPath !== undefined && (failure.code === "timeout" || failure.code === "aborted"))
					failure.spillPath = spillPath;
				resolve(err(failure));
			} else {
				const result: ShellExecResult = { exitCode: code };
				if (spillPath !== undefined) result.spillPath = spillPath;
				if (outputDetached) result.outputDetached = true;
				resolve(ok(result));
			}
		};
		const idle = () => {
			if (!exited || settled || finishing) return;
			if (idleTimer !== undefined) clearTimeout(idleTimer);
			idleTimer = setTimeout(() => {
				if (pendingBytes) idle();
				else void finish(true);
			}, PIPE_IDLE_MS);
		};
		const receive = (chunk: Buffer, stream: "stdout" | "stderr") => {
			if (settled || finishing) return;
			if (options?.spill !== undefined) {
				pendingBytes += chunk.length;
				if (!exited || pendingBytes >= SPILL_BUFFER_BYTES) pause();
				queue = queue
					.then(() => retain(chunk))
					.catch(failOutput)
					.then(() => {
						pendingBytes -= chunk.length;
						resume();
						idle();
					});
			}
			const text = decoders[stream].decode(chunk);
			if (outputWindow !== undefined) outputWindow.push(text, stream);
			else deliver(text, stream);
			idle();
		};
		child.stdout.on("data", (chunk: Buffer) => receive(chunk, "stdout"));
		child.stderr.on("data", (chunk: Buffer) => receive(chunk, "stderr"));
		child.on("error", (error) => {
			processError = error;
			void finish();
		});
		child.on("exit", (exitCode, killedBy) => {
			if (finishing || settled) return;
			exited = true;
			clearTimeout(timeoutTimer);
			// Drain the foreground pipes while a slow log write is still pending.
			resume();
			timeoutTimer = setTimeout(() => void finish(true), MAX_DRAIN_MS);
			code = exitCode ?? (killedBy ? 128 + (constants.signals[killedBy] ?? 0) : 0);
			idle();
		});
		child.on("close", () => {
			exited = true;
			void finish();
		});
		if (timeout !== undefined)
			timeoutTimer = setTimeout(() => {
				timedOut = true;
				terminate(child);
			}, timeout * 1000);
		signal?.addEventListener("abort", abort, { once: true });
		if (signal?.aborted) abort();
		child.stdin?.on("error", () => {});
		child.stdin?.end(stdinCommand);
	});
}
