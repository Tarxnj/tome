import { randomBytes } from "node:crypto";

type Attempt<T> = { id: string; expires: number; details?: T };

export class SignInAttempts<T> {
	readonly #pending = new Map<string, Attempt<T>>();

	async start(id: string, prepare: () => Promise<T>) {
		this.cancel(id);
		const state = randomBytes(32).toString("hex");
		const attempt: Attempt<T> = { id, expires: Date.now() + 600_000 };
		this.#pending.set(state, attempt);
		try {
			const details = await prepare();
			this.#check(state, attempt);
			attempt.details = details;
			return { state, details };
		} catch (error) {
			this.#pending.delete(state);
			throw error;
		}
	}

	async redeem<R>(state: string, exchange: (details: T) => Promise<R>) {
		const attempt = this.#pending.get(state);
		if (!attempt?.details) throw new Error("Sign-in was cancelled or expired. Start again from Apps.");
		const details = attempt.details;
		delete attempt.details;
		try {
			this.#check(state, attempt);
			const result = await exchange(details);
			this.#check(state, attempt);
			return result;
		} finally {
			this.#pending.delete(state);
		}
	}

	#check(state: string, attempt: Attempt<T>) {
		if (this.#pending.get(state) !== attempt || attempt.expires <= Date.now())
			throw new Error("Sign-in was cancelled or expired. Start again from Apps.");
	}

	cancel(id: string) {
		for (const [state, flow] of this.#pending)
			if (flow.id === id || flow.expires <= Date.now()) this.#pending.delete(state);
	}
}
