import { remoteTerminals } from "./ssh-terminal.ts";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/kit/context";
import { ExecutionError, getOrThrow, type ExecutionEnv } from "../execution-env.ts";
import {
	serviceObservation,
	tmuxObservation,
	type TerminalObservation,
	type TerminalReadCursor,
} from "./terminal-observation.ts";
import { terminalName as session } from "./terminal-ipc.ts";
import {
	TerminalService,
	terminalModule,
	checkCursor,
	type TerminalCursor,
	type AttachedShell,
} from "./terminal-connection.ts";
export type { TerminalCursor, AttachedShell };

const run = promisify(execFile);
const maxBuffer = 2 * 1024 * 1024;

const keys = {
	Enter: "\r",
	"C-c": "\x03",
	"C-d": "\x04",
	Escape: "\x1b",
	Tab: "\t",
	Up: "\x1b[A",
	Down: "\x1b[B",
	Left: "\x1b[D",
	Right: "\x1b[C",
	BSpace: "\x7f",
	Home: "\x1b[H",
	End: "\x1b[F",
	Delete: "\x1b[3~",
};

/** Use the local service, a remote worker negotiated over SSH, or a dedicated tmux server. */
export class TerminalSessions {
	readonly #base: string[];
	readonly #env: NodeJS.ProcessEnv;
	readonly #cwd: string;
	readonly #service?: TerminalService;
	readonly #remote?: ExecutionEnv;
	readonly #preferTmux: boolean;
	readonly #scope: string;
	#worker: ReturnType<typeof remoteTerminals> | undefined;
	constructor(options: {
		scope: string;
		cwd: string;
		directory?: string;
		env?: Record<string, string | undefined>;
		remote?: ExecutionEnv;
		/** Keep an existing remote tmux server even if a native worker is available. */
		tmux?: boolean;
	}) {
		if (!options.scope) throw new Error("Provide a stable terminal scope.");
		if (options.remote) {
			if (options.directory !== undefined || !options.cwd.startsWith("/") || options.remote.cwd !== options.cwd)
				throw new Error("Remote terminals require the selected Unix workspace folder.");
			this.#remote = options.remote;
		}
		const scope = createHash("sha256").update(options.scope).digest("hex");
		this.#scope = scope;
		this.#preferTmux = options.tmux === true;
		if (options.directory !== undefined) this.#service = new TerminalService(options.directory, scope);
		this.#base = ["-L", `tome-${scope.slice(0, 32)}`, "-f", "/dev/null"];
		this.#env = { ...(options.env ?? process.env), TMUX: undefined, LC_ALL: "C.UTF-8" };
		this.#cwd = options.cwd;
	}
	async #owner() {
		if (this.#service || !this.#remote || this.#preferTmux) return this.#service;
		this.#worker ??= remoteTerminals(this.#remote, this.#scope, this.#cwd).catch((error) => {
			this.#worker = undefined;
			throw error;
		});
		return this.#worker;
	}
	/** Resolve the owner before offering a byte stream or a tmux attachment. */
	async backend() {
		if (this.#service) return "service" as const;
		return (await this.#owner()) ? ("worker" as const) : ("tmux" as const);
	}
	#call(...args: string[]) {
		return this.#tmux(args);
	}
	async #tmux(args: string[], signal?: AbortSignal) {
		const argv = [...this.#base, ...args];
		if (this.#remote) {
			let stdout = "",
				stderr = "",
				size = 0;
			const result = getOrThrow(
				await this.#remote.exec(
					["tmux", ...argv],
					{
						timeout: 5,
						env: { LC_MESSAGES: "C", TMUX: "" },
						onOutput(text, _, info) {
							size += Buffer.byteLength(text);
							if (size > maxBuffer) throw new Error("Terminal output too large.");
							if (info.stream === "stderr") stderr += text;
							else stdout += text;
						},
					},
					signal ? withAbortSignal(signal, BACKGROUND_CONTEXT) : BACKGROUND_CONTEXT,
				),
			);
			if (result.exitCode !== 0) throw new Error(stderr.trim() || "Remote tmux command failed.");
			return stdout;
		}
		const { stdout } = await run("tmux", argv, {
			env: this.#env,
			timeout: 5000,
			maxBuffer,
			...(signal && { signal }),
		});
		return stdout;
	}
	async list(): Promise<string[]> {
		const owner = await this.#owner();
		if (owner) {
			const reply = await owner.run({ action: "list" });
			if (!reply) return [];
			if (!Array.isArray(reply.names)) throw new Error("Unexpected terminal listing.");
			return reply.names.map(session);
		}
		for (let attempt = 0; ; attempt++) {
			try {
				return (await this.#call("list-sessions", "-F", "#{session_name}")).trim().split("\n").filter(Boolean);
			} catch (error) {
				if (!(error instanceof Error) || error instanceof ExecutionError) throw error;
				// A missing executable or workspace is a setup error, even when it also reports ENOENT.
				if (
					/^(?:no server running on .+|no sessions|error connecting to .+ \(No such file or directory\))$/m.test(
						error.message,
					)
				)
					return [];
				// The server can exit between connecting and listing its final session.
				if (attempt || !error.message.includes("server exited unexpectedly")) throw error;
			}
		}
	}
	async open(name: string) {
		const owner = await this.#owner();
		if (owner) {
			const reply = await owner.run({ action: "open", name: session(name), cwd: this.#cwd, env: this.#env }, true);
			if (reply?.ok !== true) throw new Error("Unexpected terminal open response.");
			return;
		}
		await this.#call("new-session", "-d", "-c", this.#cwd, "-x", "110", "-y", "32", "-s", session(name));
	}
	async read(name: string, lines = 100) {
		if (!Number.isInteger(lines) || lines < 1 || lines > 1000) throw new Error("Read between 1 and 1000 lines.");
		const owner = await this.#owner();
		if (owner) {
			const reply = await owner.run({ action: "read", name: session(name) });
			if (typeof reply?.text !== "string") throw new Error("No such terminal.");
			return reply.text.split("\n").slice(-lines).join("\n");
		}
		return (await this.#call("capture-pane", "-p", "-S", `-${lines}`, "-t", `=${session(name)}:`))
			.trimEnd()
			.split("\n")
			.slice(-lines)
			.join("\n");
	}
	/** Return text since a previous observation, or all retained text on the first call. */
	async observe(name: string, cursor?: TerminalReadCursor, signal?: AbortSignal): Promise<TerminalObservation> {
		const target = session(name);
		checkCursor(cursor);
		signal?.throwIfAborted();
		const owner = await this.#owner();
		if (owner) {
			const reply = await owner.run(
				{ action: "read", name: target, instance: cursor?.instance, offset: cursor?.offset },
				false,
				signal,
			);
			signal?.throwIfAborted();
			return serviceObservation(reply, cursor);
		}
		const pane = `=${target}:`;
		const data = await this.#tmux(
			[
				"display-message",
				"-p",
				"-t",
				pane,
				"#{session_created}:#{pane_pid}:#{pane_id} #{pane_width} #{pane_height} #{pane_current_command}",
				";",
				"capture-pane",
				"-p",
				"-J",
				"-S",
				"-1000",
				"-t",
				pane,
			],
			signal,
		);
		signal?.throwIfAborted();
		return tmuxObservation(data, cursor);
	}
	/** Return the rendered tmux pane, excluding scrollback. The built-in service exposes a transcript only. */
	async capture(name: string): Promise<string | undefined> {
		const owner = await this.#owner();
		if (owner) return;
		return (await this.#call("capture-pane", "-p", "-t", `=${session(name)}:`)).replace(/\n$/, "");
	}
	/** Type text followed by an optional key. Use Enter to submit the line. */
	async send(name: string, text: string, key?: keyof typeof keys) {
		if (key !== undefined && !Object.hasOwn(keys, key)) throw new Error("Unknown terminal key.");
		const owner = await this.#owner();
		if (owner) {
			const data = Buffer.from(text + (key ? keys[key] : ""));
			if (data.length > 65536) throw new RangeError("Send up to 64 KiB at once.");
			const reply = await owner.run({ action: "input", name: session(name), data: data.toString("base64") });
			if (!reply?.ok) throw new Error("No such terminal.");
			return;
		}
		const target = `=${session(name)}:`;
		if (text) await this.#call("send-keys", "-t", target, "-l", "--", text);
		if (key) await this.#call("send-keys", "-t", target, key);
	}
	/** Attach to a built-in session by byte position. Detaching leaves the program alive. */
	async connect(name: string, cursor?: TerminalCursor): Promise<AttachedShell> {
		const owner = await this.#owner();
		if (!owner) throw new Error("A terminal service directory is required for a streamed connection.");
		return owner.attach(name, cursor);
	}
	/** Attach to an existing remote tmux session without creating a shell. */
	remoteAttachment(name: string) {
		if (!this.#remote) throw new Error("Expected a remote terminal.");
		return { tmuxSession: this.#scope.slice(0, 32), attachOnly: session(name) };
	}
	attach(name: string) {
		if (this.#remote) throw new Error("Use an SSH terminal for an interactive remote connection.");
		if (this.#service)
			return [process.execPath, terminalModule("client"), this.#service.root, this.#service.scope, session(name)];
		return ["tmux", ...this.#base, "attach-session", "-t", `=${session(name)}`];
	}
	/** Pin a native worker close to an observed instance when revoking an attachment. */
	async close(name: string, instance?: string) {
		const owner = await this.#owner();
		if (instance !== undefined && (!owner || this.#service || !/^[a-f0-9]{32}$/.test(instance)))
			throw new Error("Expected a remote worker terminal identity.");
		if (owner) {
			if (!(await owner.run({ action: "close", name: session(name), ...(instance && { instance }) }))?.ok)
				throw new Error("No such terminal.");
			return;
		}
		await this.#call("kill-session", "-t", `=${session(name)}`);
	}
}
