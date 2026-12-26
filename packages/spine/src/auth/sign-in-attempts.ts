import { randomBytes } from "node:crypto";
import { raceWithAbort, scheduleDeadline } from "../platform.ts";

type Attempt<T> = {
	readonly id: string;
	readonly expires: number;
	readonly controller: AbortController;
	readonly stopTimer: () => void;
	details?: T;
};

const duration = 10 * 60_000;
const expired = () => new Error("Sign-in was cancelled or expired. Start again.");

/** Give each account one pending browser sign-in. A newer request stops the previous exchange. */
export class SignInAttempts<T extends object> {
	readonly #pending = new Map<string, Attempt<T>>();
	#closed = false;

	async start(id: string, prepare: (state: string, signal: AbortSignal) => Promise<T>) {
		if (this.#closed) throw new Error("Sign-in manager is closed.");
		const state = randomBytes(32).toString("hex");
		const controller = new AbortController();
		const expires = Date.now() + duration;
		const attempt: Attempt<T> = {
			id,
			expires,
			controller,
			stopTimer: scheduleDeadline(expires, () => this.#stop(state), { ref: false }),
		};
		this.#pending.set(state, attempt);
		try {
			// A cancellation handler can itself start another sign-in.
			this.#cancelOthers(id, state);
			controller.signal.throwIfAborted();
			const details = await raceWithAbort(prepare(state, controller.signal), controller.signal);
			this.#check(state, attempt);
			attempt.details = details;
			return { state, details };
		} catch (error) {
			this.#stop(state);
			throw error;
		}
	}

	async redeem<R>(state: string, exchange: (details: T, signal: AbortSignal) => Promise<R>) {
		const attempt = this.#pending.get(state);
		if (!attempt?.details) throw expired();
		const {
			details,
			controller: { signal },
		} = attempt;
		delete attempt.details;
		try {
			this.#check(state, attempt);
			const result = await raceWithAbort(exchange(details, signal), signal);
			this.#check(state, attempt);
			this.#pending.delete(state);
			attempt.stopTimer();
			return result;
		} catch (error) {
			this.#stop(state);
			throw error;
		}
	}

	#check(state: string, attempt: Attempt<T>) {
		if (this.#pending.get(state) !== attempt || attempt.expires <= Date.now()) throw expired();
	}
	#stop(state: string) {
		const entry = this.#pending.get(state);
		if (!entry) return;
		this.#pending.delete(state);
		entry.stopTimer();
		entry.controller.abort(expired());
	}

	#cancelOthers(id: string, keep?: string) {
		for (const [state, flow] of [...this.#pending])
			if (state !== keep && (flow.id === id || flow.expires <= Date.now())) this.#stop(state);
	}
	cancel(id: string) {
		this.#cancelOthers(id);
	}

	close() {
		this.#closed = true;
		for (const state of this.#pending.keys()) this.#stop(state);
	}
}
