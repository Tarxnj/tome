import { spawn, type ChildProcess, type ChildProcessByStdio } from "node:child_process";
import { createWriteStream, type WriteStream } from "node:fs";
import { access } from "node:fs/promises";
import { constants } from "node:os";
import { join, win32 } from "node:path";
import type { Readable, Writable } from "node:stream";
import type { Context } from "@tome/core/context";
import { characterEnd } from "@tome/core/output";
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
	type ShellOutputWindow,
} from "../execution-env.ts";

function countByteNewlines(bytes: Uint8Array): number {
	let count = 0;
	for (let i = bytes.indexOf(10); i !== -1; i = bytes.indexOf(10, i + 1)) count++;
	return count;
}

function windowCut(bytes: Uint8Array, maxBytes: number, maxLines: number): number {
	const byteEdge = bytes.length > maxBytes ? characterEnd(bytes, bytes.length - maxBytes - 1) : 0;
	let lineEdge = 0;
	let count = 0;
	for (let i = bytes.lastIndexOf(10); i !== -1; i = bytes.lastIndexOf(10, i - 1)) {
		if (++count > maxLines) {
			lineEdge = i;
			break;
		}
		if (i === 0) break;
	}
	return Math.max(byteEdge, lineEdge);
}

class LiveOutputWindow {
	readonly #window: ShellOutputWindow;
	readonly #emit: (text: string, stream: "stdout" | "stderr", skipped?: ShellOutputSkip) => void;
	#segments: { stream: "stdout" | "stderr"; bytes: Buffer }[] = [];
	#pendingBytes = 0;
	#pendingNewlines = 0;
	#skippedBytes = 0;
	#skippedNewlines = 0;
	#skippedEndsWithNewline = false;
	#skippedStream: "stdout" | "stderr" = "stdout";
	#emittedOnce = false;
	#readyAt = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#closed = false;

	constructor(
		window: ShellOutputWindow,
		emit: (text: string, stream: "stdout" | "stderr", skipped?: ShellOutputSkip) => void,
	) {
		this.#window = window;
		this.#emit = emit;
	}

	push(text: string, stream: "stdout" | "stderr", schedule = true): void {
		if (!text || this.#closed) return;
		const bytes = Buffer.from(text, "utf8");
		const newlines = countByteNewlines(bytes);
		const last = this.#segments[this.#segments.length - 1];
		if (last !== undefined && last.stream === stream) {
			last.bytes = Buffer.concat([last.bytes, bytes]);
		} else {
			this.#segments.push({ stream, bytes });
		}
		this.#pendingBytes += bytes.length;
		this.#pendingNewlines += newlines;
		this.#trim();
		if (!schedule) return;
		if (!this.#emittedOnce && this.#timer === undefined) {
			this.#emittedOnce = true;
			this.flush();
			return;
		}
		if (this.#timer === undefined) {
			const delay = Math.max(0, this.#readyAt - Date.now());
			this.#timer = setTimeout(() => {
				this.#timer = undefined;
				this.flush();
			}, delay);
		}
	}

	#trim(): void {
		const maxBytes = Number.isFinite(this.#window.maxBytes)
			? Math.max(0, Math.floor(this.#window.maxBytes))
			: Number.MAX_SAFE_INTEGER;
		const maxLines = Number.isFinite(this.#window.maxLines)
			? Math.max(0, Math.floor(this.#window.maxLines))
			: Number.MAX_SAFE_INTEGER;
		if (this.#pendingBytes <= maxBytes && this.#pendingNewlines <= maxLines) return;
		const combined =
			this.#segments.length === 1 && this.#segments[0]
				? this.#segments[0].bytes
				: Buffer.concat(this.#segments.map((s) => s.bytes));
		const cut = windowCut(combined, maxBytes, maxLines);
		if (cut <= 0) return;
		const dropped = combined.subarray(0, cut);
		this.#skippedBytes += dropped.length;
		this.#skippedNewlines += countByteNewlines(dropped);
		this.#skippedEndsWithNewline = dropped[dropped.length - 1] === 10;
		let remaining = cut;
		const keptSegments: { stream: "stdout" | "stderr"; bytes: Buffer }[] = [];
		let pendingBytes = 0;
		let pendingNewlines = 0;
		for (const segment of this.#segments) {
			if (remaining >= segment.bytes.length) {
				remaining -= segment.bytes.length;
				this.#skippedStream = segment.stream;
				continue;
			}
			if (remaining > 0) this.#skippedStream = segment.stream;
			const slice = remaining > 0 ? Buffer.from(segment.bytes.subarray(remaining)) : segment.bytes;
			remaining = 0;
			if (slice.length > 0) {
				keptSegments.push({ stream: segment.stream, bytes: slice });
				pendingBytes += slice.length;
				pendingNewlines += countByteNewlines(slice);
			}
		}
		this.#segments = keptSegments;
		this.#pendingBytes = pendingBytes;
		this.#pendingNewlines = pendingNewlines;
	}

	flush(): void {
		if (this.#closed || (this.#segments.length === 0 && this.#skippedBytes === 0)) return;
		const segments = this.#segments;
		const skippedBytes = this.#skippedBytes;
		const skippedNewlines = this.#skippedNewlines;
		const skippedEndsWithNewline = this.#skippedEndsWithNewline;
		const skippedStream = this.#skippedStream;
		const emittedBytes = this.#pendingBytes;
		this.#segments = [];
		this.#pendingBytes = 0;
		this.#pendingNewlines = 0;
		this.#skippedBytes = 0;
		this.#skippedNewlines = 0;
		this.#skippedEndsWithNewline = false;
		this.#skippedStream = "stdout";
		const minIntervalMs = Number.isFinite(this.#window.minIntervalMs) ? Math.max(0, this.#window.minIntervalMs) : 0;
		const paceMs =
			Number.isFinite(this.#window.bytesPerSecond) && this.#window.bytesPerSecond > 0
				? (emittedBytes * 1000) / this.#window.bytesPerSecond
				: 0;
		this.#readyAt = Date.now() + Math.max(minIntervalMs, paceMs);
		let pendingSkip: ShellOutputSkip | undefined =
			skippedBytes > 0
				? {
						bytes: skippedBytes,
						newlines: skippedNewlines,
						endsWithNewline: skippedEndsWithNewline,
					}
				: undefined;
		for (const segment of segments) {
			if (this.#closed) return;
			const skip = pendingSkip;
			pendingSkip = undefined;
			this.#emit(segment.bytes.toString("utf8"), segment.stream, skip);
		}
		if (pendingSkip !== undefined && !this.#closed) {
			this.#emit("", skippedStream, pendingSkip);
		}
	}

	stop(): void {
		this.#closed = true;
		if (this.#timer !== undefined) {
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}
		this.#segments = [];
		this.#pendingBytes = 0;
		this.#pendingNewlines = 0;
		this.#skippedBytes = 0;
		this.#skippedNewlines = 0;
		this.#skippedEndsWithNewline = false;
		this.#skippedStream = "stdout";
	}

	finish(): void {
		if (this.#timer !== undefined) {
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}
		this.flush();
		this.stop();
	}
}

interface CommandHost {
	cwd(): string;
	shellPath?: string;
	shellEnv?: NodeJS.ProcessEnv;
	resolve(path: string): string;
	createTempFile(options: { prefix?: string; suffix?: string }, context: Context): Promise<Result<string, FileError>>;
	processes: Set<ChildProcess>;
	isCleanedUp?: () => boolean;
}

const COMMAND_ENV = "TOME_BASH_COMMAND";
const ENV_RUNNER = `: "\${${COMMAND_ENV}?tome: the command was not passed in ${COMMAND_ENV}}"; eval -- "unset ${COMMAND_ENV}; $${COMMAND_ENV}"`;

export function terminate(child: ChildProcess): void {
	if (child.pid === undefined) return;
	if (process.platform === "win32") {
		let attempted = false;
		const fallback = () => {
			if (attempted || child.exitCode !== null || child.signalCode !== null || child.killed) return;
			attempted = true;
			try {
				child.kill("SIGKILL");
			} catch (error) {
				// The process handle can close before Node delivers the exit event.
				if (error instanceof Error && "code" in error && (error.code === "EBADF" || error.code === "ESRCH")) return;
				throw error;
			}
		};
		try {
			const killer = spawn(
				join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
				["/F", "/T", "/PID", String(child.pid)],
				{ stdio: "ignore", detached: true, windowsHide: true },
			);
			killer.once("error", fallback);
			killer.once("exit", (code) => {
				if (code !== 0) fallback();
			});
		} catch {
			fallback();
		}
	} else {
		try {
			process.kill(-child.pid, "SIGKILL");
		} catch {
			child.kill("SIGKILL");
		}
	}
}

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
		const timer = setTimeout(() => {
			if (child.pid !== undefined) terminate(child);
		}, 5000);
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
		let spawnError: Error | undefined;
		let spillPath: string | undefined;
		let spill: WriteStream | undefined;
		let prefix: Buffer[] = [];
		let bytes = 0;
		let newlines = 0;
		let lastByte: number | undefined;
		let pending = 0;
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
			if (!settled && !finishing) {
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
		const write = async (chunk: Buffer) => {
			const stream = spill;
			if (stream === undefined || outputError) return;
			if (stream.errored) throw stream.errored;
			await new Promise<void>((accept, reject) => {
				stream.write(chunk, (error) => (error ? reject(error) : accept()));
			});
		};
		const retain = async (chunk: Buffer) => {
			if (options?.spill === undefined || outputError) return;
			bytes += chunk.length;
			for (const byte of chunk) if (byte === 10) newlines++;
			if (chunk.length) lastByte = chunk[chunk.length - 1];
			if (spill !== undefined) {
				await write(chunk);
				return;
			}
			prefix.push(chunk);
			if (
				bytes <= options.spill.afterBytes &&
				newlines + (lastByte !== undefined && lastByte !== 10 ? 1 : 0) <= options.spill.afterLines
			)
				return;
			const created = await host.createTempFile({ prefix: "tome-output-", suffix: ".log" }, context);
			if (!created.ok) throw created.error;
			spillPath = created.value;
			spill = createWriteStream(spillPath, { flags: "a", highWaterMark: 1024 * 1024 });
			spill.on("error", failOutput);
			for (const part of prefix) await write(part);
			prefix = [];
		};
		const finish = async () => {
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
			const wasTimedOut = timedOut;
			const wasAborted = Boolean(signal?.aborted);
			host.processes.delete(child);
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
			if (spill !== undefined) {
				const stream = spill;
				await new Promise<void>((accept) => {
					if (stream.destroyed || stream.writableFinished || stream.errored) {
						accept();
						return;
					}
					stream.once("error", () => accept());
					stream.end(() => accept());
				});
				if (stream.errored) outputError ??= stream.errored;
			}
			settled = true;
			let failure: ExecutionError | undefined;
			if (callbackError) failure = new ExecutionError("callback_error", callbackError.message, callbackError);
			else if (wasTimedOut) failure = new ExecutionError("timeout", `timeout:${timeout}`);
			else if (wasAborted) failure = new ExecutionError("aborted", "aborted");
			else if (spawnError) failure = new ExecutionError("spawn_error", spawnError.message, spawnError);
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
			} else resolve(ok({ exitCode: code, ...(spillPath === undefined ? {} : { spillPath }) }));
		};
		const idle = () => {
			if (!exited || settled || finishing) return;
			if (idleTimer !== undefined) clearTimeout(idleTimer);
			idleTimer = setTimeout(() => {
				if (pending) idle();
				else void finish();
			}, 100);
		};
		const receive = (chunk: Buffer, stream: "stdout" | "stderr") => {
			if (settled || finishing) return;
			const text = decoders[stream].decode(chunk);
			if (outputWindow !== undefined) outputWindow.push(text, stream);
			else deliver(text, stream);
			if (options?.spill !== undefined) {
				pending++;
				pause();
				queue = queue
					.then(() => retain(chunk))
					.catch(failOutput)
					.then(() => {
						pending--;
						if (!pending) resume();
						idle();
					});
			}
			idle();
		};
		child.stdout.on("data", (chunk: Buffer) => receive(chunk, "stdout"));
		child.stderr.on("data", (chunk: Buffer) => receive(chunk, "stderr"));
		child.on("error", (error) => {
			spawnError = error;
			exited = true;
			void finish();
		});
		child.on("exit", (exitCode, killedBy) => {
			exited = true;
			code = exitCode ?? (killedBy ? 128 + (constants.signals[killedBy] ?? 0) : 0);
			idle();
		});
		child.on("close", () => {
			exited = true;
			void finish();
		});
		signal?.addEventListener("abort", abort, { once: true });
		if (signal?.aborted) abort();
		if (timeout !== undefined)
			timeoutTimer = setTimeout(() => {
				timedOut = true;
				terminate(child);
			}, timeout * 1000);
		child.stdin?.on("error", () => {});
		child.stdin?.end(stdinCommand);
	});
}
