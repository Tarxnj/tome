import { createModels, registerSessionResourceCleanup } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { createActivityHost } from "../src/activities/index.ts";
import { createRegistry, createRuntime, InProcessEngine, MemoryConversationStore } from "../src/index.ts";
import { LiveStreamHub } from "../src/stream/index.ts";

describe("runtime resource cleanup", () => {
	it("attempts cleanup for every provider session even if one cleanup callback throws", async () => {
		const store = new MemoryConversationStore();
		const stream = new LiveStreamHub();
		const host = createActivityHost({ store, stream, registry: createRegistry(), models: createModels });
		const first = await store.createConversation();
		const second = await store.createConversation();
		const ids = [await host.ensureProviderSessionId(first.id), await host.ensureProviderSessionId(second.id)];
		const cleaned: (string | undefined)[] = [];
		const unregister = registerSessionResourceCleanup((id) => {
			cleaned.push(id);
			throw new Error("provider cleanup failed");
		});
		try {
			await expect(host.close()).resolves.toBeUndefined();
			expect(cleaned).toEqual(ids);
		} finally {
			unregister();
			await host.close();
			stream.close();
			await store.close();
		}
	});

	it("closes the stream and owned store when an owned engine fails during shutdown", async () => {
		class FailingEngine extends InProcessEngine {
			override async close() {
				await super.close();
				throw new Error("engine shutdown failed");
			}
		}
		const engine = new FailingEngine();
		const store = new MemoryConversationStore();
		const stream = new LiveStreamHub();
		const closeStore = vi.spyOn(store, "close");
		const closeStream = vi.spyOn(stream, "close");
		const runtime = createRuntime({
			models: createModels(),
			engine,
			store,
			stream,
			ownsEngine: true,
			ownsStore: true,
		});
		await expect(runtime.close()).rejects.toThrow("engine shutdown failed");
		expect(closeStream).toHaveBeenCalledOnce();
		expect(closeStore).toHaveBeenCalledOnce();
		await expect(runtime.close()).rejects.toThrow("engine shutdown failed");
		expect(closeStore).toHaveBeenCalledOnce();
	});
});
