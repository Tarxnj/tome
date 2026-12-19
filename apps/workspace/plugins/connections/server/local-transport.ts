import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { notifyObserver } from "@tome/core/watch";
import { isTransportMessage, McpError, type McpTransport, type McpTransportMessage } from "@tome/mcp/client";
import { killProcessGroup, scrubbedChildEnv } from "../../../src/security.js";

export class LocalMcpTransport implements McpTransport {
	onmessage?: (message: McpTransportMessage) => void;
	onclose?: () => void;
	onerror?: (error: Error) => void;
	#child: ChildProcessWithoutNullStreams | undefined;
	lastError?: string;
	constructor(
		private readonly command: string,
		private readonly args: string[],
		private readonly env: Record<string, string>,
	) {}

	async start(): Promise<void> {
		const child = spawn(this.command, this.args, {
			detached: true,
			env: scrubbedChildEnv(this.env),
			stdio: ["pipe", "pipe", "pipe"],
		});
		this.#child = child;
		let stderr = "";
		let buffer = "";
		child.stdin.on("error", (err) => this.onerror?.(err));
		child.stderr.setEncoding("utf8").on("data", (text: string) => {
			stderr = (stderr + text).slice(-2000);
		});
		child.stdout.setEncoding("utf8").on("data", (text: string) => {
			if (this.#child !== child) return;
			buffer += text;
			if (buffer.length > 16 * 1024 * 1024) {
				this.lastError = "MCP server exceeded the 16 MB message buffer.";
				this.onerror?.(new Error(this.lastError));
				void this.close();
				return;
			}
			const lines = buffer.split("\n");
			buffer = lines.pop() ?? "";
			for (const line of lines) {
				if (this.#child !== child) return;
				if (!line.trim()) continue;
				let value: unknown;
				try {
					value = JSON.parse(line);
				} catch {
					// Some local servers also log plain text to stdout.
					continue;
				}
				if (!value || typeof value !== "object" || !("jsonrpc" in value)) continue;
				if (!isTransportMessage(value)) {
					notifyObserver(() => this.onerror?.(new McpError("Invalid JSON-RPC message from MCP server")));
					continue;
				}
				notifyObserver(
					() => this.onmessage?.(value),
					(error) => this.onerror?.(error instanceof Error ? error : new McpError("MCP message handler failed")),
				);
			}
		});
		child.on("close", (code) => {
			if (this.#child !== child) return;
			this.#child = undefined;
			this.lastError = stderr.trim() || `MCP process exited with code ${code ?? "unknown"}`;
			this.onerror?.(new Error(this.lastError));
			this.onclose?.();
		});
		await new Promise<void>((resolve, reject) => {
			child.once("error", reject);
			child.once("spawn", () => {
				child.off("error", reject);
				child.on("error", (err) => this.onerror?.(err));
				resolve();
			});
		});
	}

	async send(message: McpTransportMessage) {
		const child = this.#child;
		if (!child?.stdin.writable) throw new Error("Local MCP process is unavailable.");
		await new Promise<void>((resolve, reject) =>
			child.stdin.write(`${JSON.stringify(message)}\n`, (err) => (err ? reject(err) : resolve())),
		);
	}

	async close() {
		const child = this.#child;
		this.#child = undefined;
		if (child) {
			if (child.exitCode === null && child.signalCode === null) await killProcessGroup(child.pid);
			this.onclose?.();
		}
	}
}
