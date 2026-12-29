import { constants, openSync, fstatSync, readSync, closeSync } from "node:fs";
import { notifyObserver } from "../state/observer.ts";
import { warn, errorMessage } from "../error-message.ts";

export type PolicyFileState = { readonly status: "current" } | { readonly status: "stale"; readonly error: string };

/** Read a shared, host-selected configuration file without ever writing administrator data. */
export class PolicyFile<T> {
	#value: T;
	#content: string | undefined;
	#checked = 0;
	#state: PolicyFileState = { status: "current" };
	readonly #listeners = new Set<() => void>();

	readonly path: string;
	readonly parse: (input: unknown) => T;
	readonly pollMs: number;
	constructor(path: string, parse: (input: unknown) => T, pollMs = 1000) {
		this.path = path;
		this.parse = parse;
		this.pollMs = pollMs;
		if (!Number.isFinite(pollMs) || pollMs < 0) throw new RangeError("Invalid policy polling interval.");
		const { value, content } = this.#load();
		this.#value = value;
		this.#content = content;
		this.#checked = Date.now();
	}

	#load() {
		const fd = openSync(this.path, constants.O_RDONLY | constants.O_NONBLOCK);
		try {
			const info = fstatSync(fd);
			if (!info.isFile() || info.size > 128 * 1024)
				throw new Error("Policy must be a regular file of at most 128 KiB.");
			const bytes = Buffer.alloc(info.size + 1);
			if (readSync(fd, bytes) !== info.size) throw new Error("Policy changed while reading.");
			const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, info.size));
			return { content, value: content === this.#content ? this.#value : this.parse(JSON.parse(content)) };
		} finally {
			closeSync(fd);
		}
	}

	/** The last accepted document. A missing or damaged replacement never removes its locks. */
	read(): T {
		if (Date.now() - this.#checked >= this.pollMs) this.reload();
		return structuredClone(this.#value);
	}

	get state(): PolicyFileState {
		return { ...this.#state };
	}

	/** Accept a complete replacement or retain the last accepted document and report the failure. */
	reload(): PolicyFileState {
		this.#checked = Date.now();
		let changed = false;
		try {
			const { value, content } = this.#load();
			changed = content !== this.#content || this.#state.status !== "current";
			this.#value = value;
			this.#content = content;
			this.#state = { status: "current" };
		} catch (error) {
			const message = error instanceof Error ? error.message : "Policy reload failed.";
			changed = this.#state.status !== "stale" || this.#state.error !== message;
			this.#state = { status: "stale", error: message };
		}
		if (changed)
			for (const listener of [...this.#listeners])
				notifyObserver(listener, (error) => warn(`Policy listener failed: ${errorMessage(error)}`));
		return this.state;
	}

	/** Observe accepted documents and reload failures. The caller owns polling and cleanup. */
	subscribe(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	}
}
