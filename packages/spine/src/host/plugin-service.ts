import { errorMessage, warn } from "../error-message.ts";
import type { Contribution } from "./catalog.ts";
import type { ObjectService } from "../objects/service.ts";
import type { SharedResources } from "./permissions.ts";

/** Routes, shared resources and cleanup returned from a plugin's start callback. */
export type PluginHandlers<Request, Transaction = never, Principal = Request> = {
	resources?: SharedResources<Transaction>;
	/** The host stamps each object connection with the authenticated principal. */
	objects?: readonly ObjectService<Principal>[];
	contributions?: readonly Contribution[];
	handle?: (request: Request) => boolean | Promise<boolean>;
	close?(): void | Promise<void>;
};

/** Keep one revision alive until all requests and tools using its handlers finish. */
export class PluginService<Request, Transaction, Principal = Request> {
	readonly #pending = new Set<Promise<unknown>>();
	readonly name: string;
	readonly revision: number;
	readonly instance = globalThis.crypto.randomUUID();
	validateResources() {
		const api = this.app.resources;
		if (api === undefined) return;
		if (this.name === "file" || this.name.length > 64)
			throw new Error("Shared resource extensions need a name of at most 64 characters other than file.");
		if (
			!api ||
			typeof api.list !== "function" ||
			typeof api.read !== "function" ||
			(api.write !== undefined && typeof api.write !== "function")
		)
			throw new Error("Invalid shared resource service.");
	}
	app: PluginHandlers<Request, Transaction, Principal>;
	constructor(name: string, app: PluginHandlers<Request, Transaction, Principal>, revision = 1) {
		this.name = name;
		this.app = app;
		this.revision = revision;
	}

	/** Resources accepting new work. An existing lease may finish while this service drains. */
	get resources() {
		return this.#closing ? undefined : this.app.resources;
	}

	track<T>(result: Promise<T>) {
		const promise = Promise.resolve(result);
		this.#pending.add(promise);
		return promise.finally(() => this.#pending.delete(promise));
	}
	handle(request: Request) {
		if (this.#closing) return false;
		const result = this.app.handle?.(request) ?? false;
		return typeof result === "boolean" ? result : this.track(result);
	}
	#closing?: Promise<void>;
	close() {
		this.#closing ??= Promise.resolve().then(() => this.#drain());
		return this.#closing;
	}
	async #drain() {
		while (this.#pending.size) await Promise.allSettled(this.#pending);
		try {
			await this.app.close?.();
		} catch (error) {
			warn(`Closing ${this.name}: ${errorMessage(error)}`);
		}
	}
}
