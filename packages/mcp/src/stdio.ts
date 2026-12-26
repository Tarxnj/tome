import { readMcpLines, messageLimit } from "./message-reader.ts";
import { notifyObserver } from "@tome/spine/observer";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { McpError, type McpTransport, type McpTransportMessage } from "./mcp-messages.ts";

export type StdioMcpTransportOptions = {
	readonly command: string;
	readonly args?: readonly string[];
	readonly cwd?: string;
	readonly env?: Readonly<Record<string, string | undefined>>;
	/** Retain the last 16,384 characters by default. Set to zero to discard diagnostics. */
	readonly stderrLimitChars?: number;
	/** Maximum UTF-8 bytes in one line. Defaults to 16 MiB. */
	readonly maxMessageBytes?: number;
	/** Set false to skip merging process.env. Windows can still supply system variables. */
	readonly inheritEnv?: boolean;
	/** Accept diagnostic lines on stdout. Malformed JSON-RPC envelopes are still errors. */
	readonly ignoreNonRpcOutput?: boolean;
	/** Spawn a detached group and let the host stop the whole group at shutdown. */
	readonly stopProcessGroup?: (pid: number) => void | Promise<void>;
};

/**
 * Node.js stdio MCP transport framing newline-delimited JSON-RPC 2.0 over a child process.
 */
export class StdioMcpTransport implements McpTransport {
	readonly #command: string;
	readonly #args: readonly string[];
	readonly #cwd?: string;
	readonly #env?: Readonly<Record<string, string | undefined>>;
	readonly #stderrLimit: number;
	#child: ChildProcessWithoutNullStreams | undefined;
	readonly #limit: number;
	readonly #inheritEnv: boolean;
	readonly #ignoreLogs: boolean;
	readonly #stopGroup: StdioMcpTransportOptions["stopProcessGroup"];
	lastError?: string;
	#stderr = "";
	#generation = 0;
	#draining: Promise<void> | undefined;

	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;

	constructor(options: StdioMcpTransportOptions) {
		this.#command = options.command;
		this.#limit = messageLimit(options.maxMessageBytes);
		this.#stopGroup = options.stopProcessGroup;
		this.#inheritEnv = options.inheritEnv !== false;
		this.#ignoreLogs = options.ignoreNonRpcOutput === true;
		this.#args = [...(options.args ?? [])];
		if (options.cwd !== undefined) this.#cwd = options.cwd;
		if (options.env !== undefined) this.#env = { ...options.env };
		// Windows restores the parent's search path when a child environment omits it.
		if (
			!this.#inheritEnv &&
			process.platform === "win32" &&
			!Object.entries(this.#env ?? {}).some(([key, value]) => key.toUpperCase() === "PATH" && value !== undefined)
		)
			this.#env = { ...this.#env, PATH: "" };
		this.#stderrLimit = options.stderrLimitChars ?? 16_384;
		if (!Number.isSafeInteger(this.#stderrLimit) || this.#stderrLimit < 0)
			throw new RangeError("stderrLimitChars must be a nonnegative safe integer.");
	}

	protected get running() {
		return this.#child !== undefined;
	}

	get stderr(): string {
		return this.#stderr;
	}

	async start(): Promise<void> {
		if (this.#child) return;
		this.#generation++;
		this.#draining = undefined;
		delete this.lastError;
		this.#stderr = "";
		const child = spawn(this.#command, [...this.#args], {
			cwd: this.#cwd,
			env: this.#inheritEnv ? { ...process.env, ...this.#env } : { ...this.#env },
			detached: !!this.#stopGroup,
			stdio: ["pipe", "pipe", "pipe"],
		});
		this.#child = child;

		const report = (error: unknown) => {
			if (this.#child === child)
				notifyObserver(() => this.onerror?.(error instanceof Error ? error : new McpError(String(error))));
		};
		child.stdin.on("error", report);
		child.stdout.on("error", report);
		child.stderr.on("error", report);
		const lines = readMcpLines(this.#limit, this.#ignoreLogs, report);
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			if (this.#child !== child) return;
			try {
				for (const value of lines(chunk)) {
					if (this.#child !== child) return;
					notifyObserver(() => this.onmessage?.(value), report);
				}
			} catch (error) {
				this.lastError = error instanceof Error ? error.message : String(error);
				report(error);
				if (this.#child === child) void this.close();
			}
		});

		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			if (this.#child !== child || this.#stderrLimit === 0) return;
			this.#stderr += chunk;
			if (this.#stderr.length > this.#stderrLimit) {
				this.#stderr = this.#stderr.slice(-this.#stderrLimit);
			}
		});

		// Descendants can keep the pipes open after the leader exits. On Unix the
		// process group still exists until the last descendant leaves.
		if (this.#stopGroup && process.platform !== "win32")
			child.once("exit", () => {
				if (this.#child === child) this.#draining = this.#stop(child, report);
			});
		let spawned = false;
		child.on("close", async (code) => {
			if (this.#child === child && this.#draining) await this.#draining;
			if (this.#child === child) {
				this.#child = undefined;
				if (spawned) {
					this.lastError = this.#stderr.trim() || `MCP process exited with code ${code ?? "unknown"}`;
					notifyObserver(() => this.onclose?.());
				}
			}
		});

		await new Promise<void>((resolve, reject) => {
			const onSpawn = () => {
				spawned = true;
				child.off("error", onStartError);
				child.on("error", report);
				resolve();
			};
			const onStartError = (err: Error) => {
				child.off("spawn", onSpawn);
				if (this.#child === child) {
					this.#child = undefined;
					this.lastError = err.message;
				}
				reject(new McpError(`Failed to spawn MCP server "${this.#command}": ${err.message}`));
			};
			child.once("spawn", onSpawn);
			child.once("error", onStartError);
		});
	}

	async send(message: McpTransportMessage): Promise<void> {
		const child = this.#child;
		if (!child?.stdin.writable) {
			throw new McpError("Stdio MCP transport is not connected");
		}
		const line = `${JSON.stringify(message)}\n`;
		await new Promise<void>((resolve, reject) => {
			child.stdin.write(line, "utf8", (err) => {
				if (err) reject(new McpError(`Failed writing to MCP stdin: ${err.message}`));
				else resolve();
			});
		});
	}

	async close(): Promise<void> {
		const child = this.#child;
		if (!child) return this.#draining;
		const generation = this.#generation;
		this.#child = undefined;
		const report = (error: unknown) =>
			this.#generation === generation &&
			notifyObserver(() => this.onerror?.(error instanceof Error ? error : new McpError(String(error))));
		let eof = false;
		try {
			child.stdin.end();
			eof = true;
		} catch (error) {
			report(error);
		}
		this.#draining ??= this.#stop(child, report, eof);
		await this.#draining;
		child.stdout.destroy();
		child.stderr.destroy();
		if (this.#generation === generation) notifyObserver(() => this.onclose?.());
	}

	async #stop(child: ChildProcessWithoutNullStreams, report: (error: unknown) => void, allowEof = false) {
		const active = () => child.exitCode === null && child.signalCode === null && !child.killed;
		// A cooperative server saves pending changes and exits when stdin ends.
		if (allowEof && active()) {
			await new Promise<void>((resolve) => {
				const finished = () => {
					clearTimeout(timer);
					child.off("exit", finished);
					resolve();
				};
				const timer = setTimeout(finished, 500);
				child.once("exit", finished);
			});
		}
		if (this.#stopGroup && child.pid && (process.platform !== "win32" || active())) {
			try {
				await this.#stopGroup(child.pid);
				return;
			} catch (error) {
				report(error);
			}
		}
		if (active())
			await new Promise<void>((resolve) => {
				const timer = setTimeout(() => {
					try {
						child.kill("SIGKILL");
					} catch (error) {
						report(error);
					}
					resolve();
				}, 1500);
				timer.unref?.();
				child.once("close", () => {
					clearTimeout(timer);
					resolve();
				});
				try {
					child.kill("SIGTERM");
				} catch (error) {
					report(error);
				}
			});
	}
}
