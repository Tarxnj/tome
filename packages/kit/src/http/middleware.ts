import { discard } from "./fetch-body.ts";

export type Middleware<Call> = (call: Call, next: () => Promise<Response>) => Response | Promise<Response>;

export class ResponseChain {
	readonly #replies = new Set<Response>();

	add(response: Response) {
		if (!(response instanceof Response)) throw new TypeError("HTTP handlers must return a Response.");
		this.#replies.add(response);
	}
	discardUnused(selected?: Response, error?: unknown) {
		for (const reply of this.#replies) if (reply !== selected && reply.body !== selected?.body) discard(reply, error);
	}
	run<Call extends { request: Request }>(
		call: Call,
		middleware: readonly Middleware<Call>[],
		finish: () => Response | Promise<Response>,
	) {
		const run = async (index: number): Promise<Response> => {
			call.request.signal.throwIfAborted();
			const wrapper = middleware[index];
			let active = true;
			let nested: Promise<void> | undefined;
			const next = () => {
				if (!active) return Promise.reject(new Error("HTTP middleware already completed."));
				active = false;
				const reply = run(index + 1);
				nested = reply.then(
					() => undefined,
					() => undefined,
				);
				return reply;
			};
			try {
				const response = await (wrapper ? wrapper(call, next) : finish());
				this.add(response);
				return response;
			} finally {
				active = false;
				await nested;
			}
		};
		return run(0);
	}
}
