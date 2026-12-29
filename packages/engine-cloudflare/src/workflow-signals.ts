import {
	extractErrorMeta,
	readSignalWake,
	snapshotSignalWait,
	type EngineJsonValue,
	type SignalSubscription,
	type SignalWake,
	type WorkflowContext,
} from "@tome/core/engine";
import { cloneJson, copyJson, parseJson } from "@tome/kit/json";
import type { CloudflareWorkflowStep } from "./workflow-bindings.ts";

function fnv1aHex(input: string): string {
	let hash = 2166136261;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
}

function sanitizeSlug(input: string, maxLength: number): string {
	const cleaned = input.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
	return (cleaned || "s").slice(0, maxLength);
}

/**
 * Deterministically maps a tome `(signal, key)` pair to a Cloudflare Workflows event `type`
 * matching `^[a-zA-Z0-9_][a-zA-Z0-9_-]*$` with a stable suffix.
 */
export function encodeCloudflareEventType(signal: string, key: string): string {
	const sigSlug = sanitizeSlug(signal, 28);
	const keySlug = sanitizeSlug(key, 28);
	const digest = fnv1aHex(`${signal.length}:${signal}|${key.length}:${key}`);
	return `tome_${sigSlug}_${keySlug}_${digest}`;
}

function isTimeoutError(error: unknown): boolean {
	const message = extractErrorMeta(error).message;
	const name = error instanceof Error ? error.name : "";
	return /timed?\s*out|timeout/i.test(message) || /timeout/i.test(name);
}

function decodeEventPayload(raw: unknown): EngineJsonValue {
	if (typeof raw === "string") {
		try {
			return parseJson(raw);
		} catch {
			return raw;
		}
	}
	if (raw === undefined) return null;
	return copyJson(raw, { omitUndefinedProperties: true });
}

type Delivery = { wake: SignalWake; next: Promise<Delivery> };

/** Read each named wait independently. Only a recorded winner advances the queue for this signal and key. */
class SignalDeliveries {
	#tail = Promise.withResolvers<Delivery>();
	#head = this.#tail.promise;

	wait(event: Promise<SignalWake>, consumed: Promise<boolean>): Promise<SignalWake> {
		const head = this.#head;
		const candidate = Promise.withResolvers<SignalWake>();
		head.then(({ wake }) => candidate.resolve(wake));
		this.#head = consumed.then(async (used) => (used ? (await head).next : head));
		event.then((wake) => {
			const next = Promise.withResolvers<Delivery>();
			this.#tail.resolve({ wake, next: next.promise });
			this.#tail = next;
		}, candidate.reject);
		return candidate.promise;
	}
}

export function createSignalWaiter(
	step: CloudflareWorkflowStep,
	{
		legacyJournal,
		operationKey,
		readSignalTime,
	}: {
		legacyJournal: boolean;
		operationKey: (name: string) => string;
		readSignalTime: (stepKey: string) => Promise<number>;
	},
): WorkflowContext["waitForSignal"] {
	const legacyEvents = legacyJournal ? new Set<string>() : undefined;
	const deliveries = new Map<string, SignalDeliveries>();
	const address = (sub: SignalSubscription) => JSON.stringify([sub.signal, sub.key]);

	return async <T extends EngineJsonValue = EngineJsonValue>(
		stepKey: string,
		targets: readonly SignalSubscription[],
		waitOpts?: { readonly deadlineMs?: number },
	): Promise<SignalWake<T>> => {
		const { subscriptions, deadlineMs } = snapshotSignalWait(stepKey, targets, waitOpts);
		const signalKey = operationKey(`signal:${stepKey}`);
		if (subscriptions.length === 0 && deadlineMs !== undefined) {
			await step.sleepUntil(`signal_timeout:${stepKey}`, deadlineMs);
			return { kind: "timeout" };
		}
		let timeoutMs: number | undefined;
		if (deadlineMs !== undefined) {
			const current = await readSignalTime(stepKey);
			const remaining = deadlineMs - current;
			if (remaining <= 0) return { kind: "timeout" };
			timeoutMs = remaining;
		}
		const single = subscriptions.length === 1;
		const waits = new Map<string, Promise<SignalWake>>();
		const decision = Promise.withResolvers<string | undefined>();
		let reused = false;
		for (const [index, sub] of subscriptions.entries()) {
			const id = address(sub);
			if (waits.has(id)) continue;
			const original = single ? signalKey : `${signalKey}:${index}`;
			const indexed = legacyEvents ? legacyEvents.has(original) : !single;
			const name = indexed ? `signal_event:${index}:${stepKey}` : original;
			legacyEvents?.add(name);
			const receive = async (): Promise<SignalWake> => {
				const type = encodeCloudflareEventType(sub.signal, sub.key);
				const event = await step.waitForEvent(name, {
					type,
					...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
				});
				if (event.type !== type) throw new TypeError("Invalid stored signal event type");
				return { kind: "signal", ...sub, value: decodeEventPayload(event.payload) };
			};
			let queue = deliveries.get(id);
			if (queue) reused = true;
			else {
				queue = new SignalDeliveries();
				deliveries.set(id, queue);
			}
			const consumed = decision.promise.then((selected) => selected === id);
			waits.set(id, queue.wait(receive(), consumed));
		}
		const [first] = waits.values();
		let consumed: string | undefined;
		try {
			const selected = single && first ? first : Promise.any(waits.values());
			const pending =
				reused && deadlineMs !== undefined
					? Promise.race([
							selected,
							step.sleepUntil(`signal_timeout:${stepKey}`, deadlineMs).then(() => ({ kind: "timeout" })),
						])
					: selected;
			const candidate = await pending.catch((error: unknown) => {
				if (
					timeoutMs !== undefined &&
					(single ? isTimeoutError(error) : error instanceof AggregateError && error.errors.every(isTimeoutError))
				)
					return { kind: "timeout" };
				throw error;
			});
			let locked: EngineJsonValue = candidate;
			if (!single || reused) {
				const raw = await step.do(`signal_winner:${stepKey}`, async () => JSON.stringify(cloneJson(candidate)));
				locked = parseJson(raw);
			}
			const winner = readSignalWake<T>(locked, subscriptions);
			if (winner.kind === "signal") consumed = address(winner);
			return winner;
		} finally {
			decision.resolve(consumed);
		}
	};
}
