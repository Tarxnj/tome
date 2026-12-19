import { notifyObserver } from "@tome/core/watch";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { isTransportMessage, McpError, type McpTransport, type McpTransportMessage } from "./mcp-messages.ts";

export type StdioMcpTransportOptions = {
	readonly command: string;
	readonly args?: readonly string[];
	readonly cwd?: string;
	readonly env?: Readonly<Record<string, string | undefined>>;
	/** Retain the last 16,384 characters by default. Set to zero to discard diagnostics. */
	readonly stderrLimitChars?: number;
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
	#buffer = "";
	#stderr = "";
	#generation = 0;

	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;

	constructor(options: StdioMcpTransportOptions) {
		this.#command = options.command;
		this.#args = [...(options.args ?? [])];
		if (options.cwd !== undefined) this.#cwd = options.cwd;
		if (options.env !== undefined) this.#env = { ...options.env };
		this.#stderrLimit = options.stderrLimitChars ?? 16_384;
		if (!Number.isSafeInteger(this.#stderrLimit) || this.#stderrLimit < 0)
			throw new RangeError("stderrLimitChars must be a nonnegative safe integer.");
	}

	get stderr(): string {
		return this.#stderr;
	}

	async start(): Promise<void> {
		if (this.#child) return;
		this.#generation++;
		this.#buffer = "";
		this.#stderr = "";
		const child = spawn(this.#command, [...this.#args], {
			cwd: this.#cwd,
			env: this.#env ? { ...process.env, ...this.#env } : process.env,
			stdio: ["pipe", "pipe", "pipe"],
		});
		this.#child = child;

		child.stdin.on("error", (err) => {
			if (this.#child === child) this.onerror?.(err);
		});

		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			if (this.#child !== child) return;
			this.#buffer += chunk;
			let newline = this.#buffer.indexOf("\n");
			while (newline !== -1 && this.#child === child) {
				const rawLine = this.#buffer.slice(0, newline).replace(/\r$/, "").trim();
				this.#buffer = this.#buffer.slice(newline + 1);
				if (rawLine) {
					try {
						const parsed: unknown = JSON.parse(rawLine);
						if (isTransportMessage(parsed)) {
							this.onmessage?.(parsed);
						} else {
							this.onerror?.(new McpError("Received non-JSON-RPC message from MCP server"));
						}
					} catch (error) {
						this.onerror?.(
							new McpError(
								`Invalid JSON-RPC message from MCP server: ${error instanceof Error ? error.message : String(error)}`,
							),
						);
					}
				}
				newline = this.#buffer.indexOf("\n");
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

		let spawned = false;
		child.on("close", () => {
			if (this.#child === child) {
				this.#child = undefined;
				if (spawned) this.onclose?.();
			}
		});

		await new Promise<void>((resolve, reject) => {
			const onSpawn = () => {
				spawned = true;
				child.off("error", onStartError);
				child.on("error", (err) => {
					if (this.#child === child) this.onerror?.(err);
				});
				resolve();
			};
			const onStartError = (err: Error) => {
				child.off("spawn", onSpawn);
				if (this.#child === child) this.#child = undefined;
				reject(new McpError(`Failed to spawn MCP server "${this.#command}": ${err.message}`));
			};
			child.once("spawn", onSpawn);
			child.once("error", onStartError);
		});
	}

	async send(message: McpTransportMessage): Promise<void> {
		const child = this.#child;
		if (!child || child.stdin.destroyed) {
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
		if (!child) return;
		const generation = this.#generation;
		this.#buffer = "";
		this.#child = undefined;
		const report = (error: unknown) =>
			this.#generation === generation &&
			notifyObserver(() => this.onerror?.(error instanceof Error ? error : new McpError(String(error))));
		try {
			child.stdin.end();
		} catch (error) {
			report(error);
		}
		if (child.exitCode === null && child.signalCode === null && !child.killed) {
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
		if (this.#generation === generation) this.onclose?.();
	}
}
