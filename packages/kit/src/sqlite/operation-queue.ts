export class OperationQueue {
	#tail: Promise<void> = Promise.resolve();
	#waiting = 0;

	run<T>(operation: () => T | Promise<T>): Promise<T> {
		if (this.#waiting !== 0) return this.#append(operation);
		this.#waiting++;
		const barrier = Promise.withResolvers<void>();
		this.#tail = barrier.promise;
		const release = () => {
			this.#waiting--;
			barrier.resolve();
		};
		try {
			const value = operation();
			if (value !== null && (typeof value === "object" || typeof value === "function") && "then" in value)
				return Promise.resolve(value).finally(release);
			release();
			return Promise.resolve(value);
		} catch (error) {
			release();
			return Promise.reject(error);
		}
	}

	hold<T>(operation: () => Promise<T>): Promise<T> {
		return this.#append(operation);
	}

	runAsync<T>(operation: () => Promise<T>): Promise<T> {
		return this.run(operation);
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
