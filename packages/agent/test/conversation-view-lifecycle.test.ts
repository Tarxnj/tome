import { createModels } from "@tome/ai";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { describe, expect, it } from "vitest";
import { ConversationViewSource } from "../src/conversations/conversation-view.ts";
import { createRuntime, MemoryConversationStore } from "../src/index.ts";

async function sourceFixture(failFirstRead = false) {
	const runtime = createRuntime({ models: createModels() });
	const chat = await runtime.createConversation();
	const snapshot = await chat.snapshot();
	let streams = 0;
	let commits = 0;
	let released = 0;
	const source = new ConversationViewSource(
		{
			...chat,
			subscribe() {
				streams++;
				return () => {
					streams--;
				};
			},
		},
		() => ({ tools: [] }),
		async () => {
			if (failFirstRead) throw new Error("failed first read");
			return { ...snapshot, state: {} };
		},
		() => {
			commits++;
			return () => {
				commits--;
			};
		},
		() => {
			released++;
		},
	);
	return { runtime, source, counts: () => ({ streams, commits, released }) };
}

describe("conversation view attachment ownership", () => {
	it("releases a source once its concurrent attachments have all stopped", async () => {
		const fixture = await sourceFixture();
		const [first, second] = await Promise.all([fixture.source.watch(), fixture.source.watch()]);
		expect(fixture.counts()).toEqual({ streams: 2, commits: 2, released: 0 });
		await first.stop();
		expect(fixture.counts()).toEqual({ streams: 1, commits: 1, released: 0 });
		const third = await fixture.source.watch();
		await Promise.all([second.stop(), third.stop()]);
		expect(fixture.counts()).toEqual({ streams: 0, commits: 0, released: 1 });
		fixture.source.close();
		expect(fixture.counts()).toEqual({ streams: 0, commits: 0, released: 1 });
		await fixture.runtime.close();
	});

	it("releases failed initial reads without retaining the source", async () => {
		const fixture = await sourceFixture(true);
		await expect(fixture.source.watch()).rejects.toThrow("failed first read");
		expect(fixture.counts()).toEqual({ streams: 0, commits: 0, released: 1 });
		await fixture.runtime.close();
	});

	it("releases a pre-aborted acquisition before subscribing", async () => {
		const fixture = await sourceFixture();
		await expect(
			fixture.source.watch({}, { ...BACKGROUND_CONTEXT, abortSignal: AbortSignal.abort() }),
		).rejects.toThrow();
		expect(fixture.counts()).toEqual({ streams: 0, commits: 0, released: 1 });
		await fixture.runtime.close();
	});

	it("detaches runtime acquisitions whose first storage read fails", async () => {
		let subscriptions = 0;
		const store = Object.assign(new MemoryConversationStore(), {
			subscribeCommits: () => {
				subscriptions++;
				return () => {
					subscriptions--;
				};
			},
		});
		const runtime = createRuntime({ models: createModels(), store });
		const chat = await runtime.createConversation();
		const read = store.getActiveRun.bind(store);
		store.getActiveRun = async () => {
			throw new Error("failed first read");
		};
		await expect(chat.watchView()).rejects.toThrow("failed first read");
		expect(subscriptions).toBe(0);
		store.getActiveRun = read;
		const watch = await chat.watchView();
		expect(subscriptions).toBe(1);
		await watch.stop();
		expect(subscriptions).toBe(0);
		await runtime.close();
	});

	it.each(["watch", "observe"])("detaches pending %s initialization as soon as the runtime closes", async (kind) => {
		let subscriptions = 0;
		const store = Object.assign(new MemoryConversationStore(), {
			subscribeCommits: () => {
				subscriptions++;
				return () => {
					subscriptions--;
				};
			},
		});
		const runtime = createRuntime({ models: createModels(), store });
		const chat = await runtime.createConversation();
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const read = store.getActiveRun.bind(store);
		store.getActiveRun = async (...args) => {
			entered.resolve();
			await release.promise;
			return read(...args);
		};
		const ends: string[] = [];
		const pending =
			kind === "watch"
				? chat.watchView()
				: chat.observeView({
						advance() {
							throw new Error("closed observer advanced");
						},
						end(end) {
							ends.push(end.kind);
						},
					});
		await entered.promise;
		expect(subscriptions).toBe(1);
		await runtime.close();
		expect(subscriptions).toBe(0);
		release.resolve();
		const acquired = await pending;
		if ("closed" in acquired) expect(await acquired.closed).toEqual({ kind: "ended" });
		else {
			await Promise.resolve();
			expect(ends).toEqual(["ended"]);
			acquired.detach();
		}
		expect(subscriptions).toBe(0);
	});

	it("preserves own namespace keys through JSON serialization", async () => {
		const runtime = createRuntime({ models: createModels() });
		const chat = await runtime.createConversation();
		const namespaces = ["__proto__", "constructor", "toString", "plain"];
		for (const namespace of namespaces) await chat.putState(namespace, { label: namespace });
		const watch = await chat.watchView({ namespaces });
		for (const namespace of namespaces) expect(Object.hasOwn(watch.value.state, namespace)).toBe(true);
		const roundTrip = JSON.parse(JSON.stringify(watch.value.state));
		for (const namespace of namespaces) expect(roundTrip[namespace]).toEqual({ label: namespace });
		await watch.stop();
		await runtime.close();
	});
});

it("reports a failed observer end callback without rejecting detached work", async () => {
	const reports: unknown[] = [];
	const runtime = createRuntime({
		models: createModels(),
		onReport(error, info) {
			reports.push([error, info.kind]);
		},
	});
	const failure = new Error("observer end failed");
	try {
		const chat = await runtime.createConversation();
		const observation = await chat.observeView({
			advance() {},
			end() {
				throw failure;
			},
		});
		observation.detach();
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(reports).toEqual([[failure, "listener_error"]]);
	} finally {
		await runtime.close();
	}
});
