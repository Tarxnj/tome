export class OperationQueue {
	#tail: Promise<void> = Promise.resolve();
	#waiting = 0;

	run<T>(operation: () => T | Promise<T>): Promise<T> {
		if (this.#waiting !== 0) return this.#append(operation);
		this.#waiting++;
		const barrier = Promise.withResolvers<void>();
		this.#tail = barrier.promise;
		let out: T | Promise<T>;
		try {
			out = operation();
		} catch (error) {
			this.#waiting--;
			barrier.resolve();
			return Promise.reject(error);
		}
		if (out !== null && (typeof out === "object" || typeof out === "function") && "then" in out) {
			return Promise.resolve(out).finally(() => {
				this.#waiting--;
				barrier.resolve();
			});
		}
		this.#waiting--;
		barrier.resolve();
		return Promise.resolve(out);
	}

	hold<T>(operation: () => Promise<T>): Promise<T> {
		return this.#append(operation);
	}

	runAsync<T>(operation: () => Promise<T>): Promise<T> {
		if (this.#waiting !== 0) return this.#append(operation);
		this.#waiting++;
		const barrier = Promise.withResolvers<void>();
		this.#tail = barrier.promise;
		let result: Promise<T>;
		try {
			result = operation();
		} catch (error) {
			result = Promise.reject(error);
		}
		return result.finally(() => {
			this.#waiting--;
			barrier.resolve();
		});
	}

	#append<T>(operation: () => T | Promise<T>): Promise<T> {
		this.#waiting++;
		const result = this.#tail.then(operation).finally(() => {
			this.#waiting--;
		});
		this.#tail = result.then(
			() => {},
			() => {},
		);
		return result;
	}
}
