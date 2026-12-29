import type { RunSession, StartRunOptions } from "./durable-engine.ts";
import { isEngineKey, snapshotRunOptions } from "./run-record.ts";

/** A stable name identifies the caller. A fresh token distinguishes each incarnation. */
export type RunSessionKey = { readonly name: string; readonly token: string };

/** Adapters must check the current token in the same transaction as admission or closure. */
export async function createRunSession(
	{ name, token }: RunSessionKey,
	driver: {
		change(key: RunSessionKey, action: "replace" | "close", reason: string): Promise<void>;
		admit(key: RunSessionKey, options: StartRunOptions): Promise<boolean>;
	},
): Promise<RunSession> {
	if (!isEngineKey(name) || !name.trim() || name.length > 256)
		throw new TypeError("Expected a nonempty run session name of at most 256 characters");
	if (!isEngineKey(token)) throw new TypeError("Expected a fresh run session token");
	const key = Object.freeze({ name, token });
	await driver.change(key, "replace", "Run session replaced");
	return {
		async startRun(request) {
			const options = snapshotRunOptions(request);
			const created = await driver.admit(key, options);
			return { runId: options.runId, created };
		},
		close: () => driver.change(key, "close", "Run session closed"),
	};
}
