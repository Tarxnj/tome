import { fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Type } from "typebox";
import { PairedDeviceSchema, readSchema } from "@tome/shared";
import type { CreateServerOptions } from "../../../src/http/http-server.js";
import { prepareDataDirectory, resolveDataDirectory } from "../../../src/security.js";
import { realpathSync } from "node:fs";

export type OwnerOptions = Pick<
	CreateServerOptions,
	| "policyFile"
	| "shortcutsFile"
	| "maxSubagentDepth"
	| "isolateWorkspaces"
	| "sessionWorkers"
	| "disabledExtensions"
	| "disabledApps"
	| "webDistDir"
>;
export interface OwnerAccount {
	id: string;
	name: string;
	route: string;
}
export type OwnerRequest = {
	seq: number;
	command:
		| { op: "open"; options: OwnerOptions; account: OwnerAccount; origin: string; proof: string }
		| { op: "login"; name: string }
		| { op: "sessions" }
		| { op: "idle" }
		| { op: "revoke"; session: string }
		| { op: "close" };
};
export type OwnerReply = { seq: number; ok: false } | { seq: number; ok: true; value: unknown };

function accountDirectory(parent: string, child: string) {
	const path = join(parent, child);
	if (resolveDataDirectory(path) !== path || prepareDataDirectory(path) !== path || realpathSync(path) !== path)
		throw new Error("Invalid owner directory.");
	return path;
}

function environment(home: string) {
	const env: NodeJS.ProcessEnv = { HOME: home, USERPROFILE: home };
	for (const key of [
		"PATH",
		"SystemRoot",
		"WINDIR",
		"PATHEXT",
		"LANG",
		"LC_ALL",
		"TZ",
		"TERM",
		"COMSPEC",
		"TMPDIR",
		"TEMP",
		"TMP",
		"TOME_SQLITE_SYNCHRONOUS",
	]) {
		const value = process.env[key];
		if (value) env[key] = value;
	}
	env.XDG_CONFIG_HOME = join(home, ".config");
	env.XDG_DATA_HOME = join(home, ".local", "share");
	env.APPDATA = join(home, "AppData", "Roaming");
	env.LOCALAPPDATA = join(home, "AppData", "Local");
	return env;
}

/** One regular host process per active owner, with no public or desktop listener. */
export class OwnerProcess {
	readonly proof = randomBytes(32).toString("base64url");
	readonly #worker: ChildProcess;
	readonly #pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
	#seq = 0;
	#closed = false;
	#closing: Promise<void> | undefined;
	readonly #exited: Promise<void>;
	readonly ready: Promise<number>;
	constructor(
		dataDir: string,
		readonly account: OwnerAccount,
		readonly origin: string,
		options: OwnerOptions,
	) {
		if (!/^[a-f0-9-]{36}$/.test(account.id)) throw new Error("Invalid owner identifier.");
		const home = accountDirectory(accountDirectory(dataDir, "workspace-owners"), account.id);
		accountDirectory(home, "space");
		const source = import.meta.url.endsWith(".ts");
		const worker = fork(new URL(source ? "./owner-worker.ts" : "./owner-worker.js", import.meta.url), [], {
			env: environment(home),
			execArgv: source ? ["--import", import.meta.resolve("tsx")] : [],
			cwd: home,
			stdio: ["ignore", "ignore", "inherit", "ipc"],
			serialization: "advanced",
		});
		this.#worker = worker;
		this.#exited = new Promise((resolve) =>
			worker.once("close", () => {
				this.#stopPending();
				resolve();
			}),
		);
		worker.on("error", () => this.#stopPending());
		worker.on("disconnect", () => this.#stopPending());
		worker.on("message", (reply: OwnerReply) => {
			const pending = this.#pending.get(reply.seq);
			if (!pending) return;
			if (reply.ok) pending.resolve(reply.value);
			else pending.reject(new Error("The owner workspace could not complete that operation."));
		});
		this.ready = this.#call({ op: "open", options, account, origin, proof: this.proof }, 30000).then((value) =>
			readSchema(Type.Integer({ minimum: 1, maximum: 65535 }), value),
		);
	}
	get active() {
		return !this.#closed && !this.#closing;
	}
	#stopPending() {
		this.#closed = true;
		for (const action of this.#pending.values()) action.reject(new Error("The workspace closed."));
		this.#pending.clear();
	}
	#call(command: OwnerRequest["command"], timeout = 5000): Promise<unknown> {
		const seq = ++this.#seq;
		return new Promise((resolve, reject) => {
			if (this.#closed) return reject(new Error("The workspace closed."));
			const timer = setTimeout(() => finish(new Error("The workspace did not respond.")), timeout).unref();
			const finish = (error: Error | null, value?: unknown) => {
				clearTimeout(timer);
				this.#pending.delete(seq);
				if (error) reject(error);
				else resolve(value);
			};
			this.#pending.set(seq, { resolve: (value) => finish(null, value), reject: finish });
			this.#worker.send({ seq, command } satisfies OwnerRequest, (error) => {
				if (error) finish(error);
			});
		});
	}
	async signIn(name: string) {
		return readSchema(Type.String(), await this.#call({ op: "login", name }));
	}
	async sessions() {
		return readSchema(Type.Array(PairedDeviceSchema), await this.#call({ op: "sessions" }));
	}
	async idle() {
		await this.ready;
		return readSchema(Type.Boolean(), await this.#call({ op: "idle" }));
	}
	async revoke(session: string) {
		await this.#call({ op: "revoke", session });
	}
	close() {
		this.#closing ??= this.#shutdown();
		return this.#closing;
	}
	async #shutdown() {
		const kill = setTimeout(() => this.#worker.kill("SIGKILL"), 5000).unref();
		try {
			if (!this.#closed) await this.#call({ op: "close" }, 4000).catch(() => this.#worker.kill("SIGTERM"));
			await this.#exited;
		} finally {
			clearTimeout(kill);
		}
	}
}
