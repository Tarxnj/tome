import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
const run = promisify(execFile);

function session(name: string) {
	if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(name))
		throw new Error("Use a short terminal name starting with a letter.");
	return name;
}

/** Persistent shells in a dedicated tmux server. A scope groups sessions for the same local OS user. */
export class TerminalSessions {
	readonly #base: string[];
	readonly #env: NodeJS.ProcessEnv;
	readonly #cwd: string;
	constructor(options: { scope: string; cwd: string; env?: Record<string, string | undefined> }) {
		if (!options.scope) throw new Error("Provide a stable terminal scope.");
		this.#base = [
			"-L",
			`tome-${createHash("sha256").update(options.scope).digest("hex").slice(0, 32)}`,
			"-f",
			"/dev/null",
		];
		this.#env = { ...(options.env ?? process.env), TMUX: undefined, LC_ALL: "C.UTF-8" };
		this.#cwd = options.cwd;
	}
	async #call(...args: string[]) {
		const { stdout } = await run("tmux", [...this.#base, ...args], {
			env: this.#env,
			timeout: 5000,
			maxBuffer: 2 * 1024 * 1024,
		});
		return stdout;
	}
	async list(): Promise<string[]> {
		for (let attempt = 0; ; attempt++) {
			try {
				return (await this.#call("list-sessions", "-F", "#{session_name}")).trim().split("\n").filter(Boolean);
			} catch (error) {
				if (!(error instanceof Error)) throw error;
				if (/no server running|no sessions|No such file or directory/.test(error.message)) return [];
				// The server can exit between connecting and listing its final session.
				if (attempt || !error.message.includes("server exited unexpectedly")) throw error;
			}
		}
	}
	async open(name: string) {
		await this.#call("new-session", "-d", "-c", this.#cwd, "-x", "110", "-y", "32", "-s", session(name));
	}
	async read(name: string, lines = 100) {
		if (!Number.isInteger(lines) || lines < 1 || lines > 1000) throw new Error("Read between 1 and 1000 lines.");
		return (await this.#call("capture-pane", "-p", "-S", `-${lines}`, "-t", `=${session(name)}:`))
			.trimEnd()
			.split("\n")
			.slice(-lines)
			.join("\n");
	}
	async send(name: string, text: string, key?: "Enter" | "C-c" | "C-d" | "Escape" | "Tab" | "Up" | "Down") {
		const target = `=${session(name)}:`;
		if (text) await this.#call("send-keys", "-t", target, "-l", "--", text);
		if (key) await this.#call("send-keys", "-t", target, key);
	}
	attach(name: string) {
		return ["tmux", ...this.#base, "attach-session", "-t", `=${session(name)}`];
	}
	async close(name: string) {
		await this.#call("kill-session", "-t", `=${session(name)}`);
	}
}
