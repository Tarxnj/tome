import { EventEmitter, getEventListeners, once } from "node:events";
import { MessageChannel } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_IMAGE_LIMITS, fromBase64 } from "../src/index.ts";
import type { PrepareRequest } from "../src/node-worker.ts";

const png = fromBase64(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAP8FAAH/+lyI0QAAAABJRU5ErkJggg==",
);
class Channel extends EventEmitter {
	readonly inbox: PrepareRequest[] = [];
	postMessage(input: PrepareRequest) {
		this.inbox.push(input);
	}
	ref() {}
	unref() {}
	terminate() {
		this.emit("exit", 0);
	}
}
async function open(channel: Channel) {
	vi.doMock("node:worker_threads", () => ({
		Worker: function Worker() {
			return channel;
		},
	}));
	const { createNodePhotonImages } = await import("../src/node.ts");
	const images = await createNodePhotonImages();
	return (signal?: AbortSignal) => images.prepare(png, "image/png", DEFAULT_IMAGE_LIMITS, signal);
}
afterEach(() => {
	vi.doUnmock("node:worker_threads");
	vi.doUnmock("node:fs/promises");
	vi.doUnmock("../src/photon.ts");
	vi.resetModules();
});

it("routes out-of-order replies, ignores a duplicate and never retries a decode failure inline", async () => {
	const channel = new Channel();
	const request = await open(channel);
	const first = request(),
		second = request();
	const [a, b] = channel.inbox;
	expect(a?.id).not.toBe(b?.id);
	channel.emit("message", { kind: "ready" });
	channel.emit("message", { kind: "progress", id: a?.id });
	channel.emit("message", { kind: "failed", id: b?.id, error: "decode failed" });
	channel.emit("message", { kind: "prepared", id: b?.id, result: undefined });
	channel.emit("message", { kind: "prepared", id: a?.id, result: { data: "one", mimeType: "image/png" } });
	await expect(second).rejects.toThrow("decode failed");
	await expect(first).resolves.toHaveProperty("data", "one");
	const interrupted = request();
	channel.terminate();
	await expect(interrupted).rejects.toThrow("exited");
});
it("shares a single inline decoder across requests when worker initialization fails asynchronously", async () => {
	const read = vi.fn(readFile);
	vi.doMock("node:fs/promises", () => ({ readFile: read }));
	const channel = new Channel();
	const request = await open(channel);
	const result = Promise.all([request(), request()]);
	channel.emit("error", new Error("worker unavailable"));
	for (const image of await result) expect(image?.mimeType).toBe("image/png");
	expect(read).toHaveBeenCalledOnce();
});
it("ignores unrelated messages before the image worker starts", async () => {
	const channel = new Channel();
	const request = await open(channel);
	const result = request();
	channel.emit("message", { "watch:require": ["worker.js"] });
	channel.emit("error", new Error("worker unavailable"));
	await expect(result).resolves.toMatchObject({ mimeType: "image/png" });
});
it("rejects starting the image worker without a parent", async () => {
	vi.doMock("node:worker_threads", () => ({ parentPort: null }));
	await expect(import("../src/node-worker.ts")).rejects.toThrow("needs a parent thread");
});
it("returns a correlated failure when the decoder rejects with a string", async () => {
	const { port1, port2 } = new MessageChannel();
	vi.doMock("node:worker_threads", () => ({ parentPort: port1 }));
	vi.doMock("../src/photon.ts", () => ({
		createPhotonImages: () => ({ prepare: () => Promise.reject("decoder unavailable") }),
	}));
	try {
		await import("../src/node-worker.ts");
		expect(await once(port2, "message")).toEqual([{ kind: "ready" }]);
		port2.postMessage({ id: 9, bytes: png, mimeType: "image/png", limits: DEFAULT_IMAGE_LIMITS });
		expect(await once(port2, "message")).toEqual([{ kind: "failed", id: 9, error: "decoder unavailable" }]);
	} finally {
		port1.close();
		port2.close();
	}
});

it("cancels a single request without releasing the shared decoder while another request needs it", async () => {
	const channel = new Channel();
	const terminate = vi.spyOn(channel, "terminate");
	const run = await open(channel);
	const first = new AbortController();
	const second = new AbortController();
	const interrupted = run(first.signal);
	const survivor = run(second.signal);
	channel.emit("message", { kind: "ready" });
	first.abort(new Error("cancel the first screenshot"));
	await expect(interrupted).rejects.toBe(first.signal.reason);
	expect(getEventListeners(first.signal, "abort")).toHaveLength(0);
	expect(terminate).not.toHaveBeenCalled();
	channel.emit("message", { kind: "prepared", id: channel.inbox[0]?.id, result: undefined });
	channel.emit("message", {
		kind: "prepared",
		id: channel.inbox[1]?.id,
		result: { data: "two", mimeType: "image/png" },
	});
	second.abort();
	await expect(survivor).resolves.toHaveProperty("data", "two");
	expect(getEventListeners(second.signal, "abort")).toHaveLength(0);
	expect(terminate).not.toHaveBeenCalled();
});

it("skips a cancelled launch and stops the worker when its last requester leaves", async () => {
	const channel = new Channel();
	const terminate = vi.spyOn(channel, "terminate");
	const run = await open(channel);
	const stopped = AbortSignal.abort("cancel before startup");
	await expect(run(stopped)).rejects.toBe(stopped.reason);
	expect(channel.inbox).toHaveLength(0);
	const waiting = new AbortController();
	const pending = run(waiting.signal);
	waiting.abort();
	await expect(pending).rejects.toBe(waiting.signal.reason);
	expect(terminate).toHaveBeenCalledOnce();
	expect(getEventListeners(waiting.signal, "abort")).toHaveLength(0);
});

it("does not switch an interrupted request to inline decoding on worker failure", async () => {
	const channel = new Channel();
	const run = await open(channel);
	const owner = new AbortController();
	const pending = run(owner.signal);
	channel.emit("error", new Error("worker unavailable"));
	owner.abort();
	await expect(pending).rejects.toBe(owner.signal.reason);
	expect(getEventListeners(owner.signal, "abort")).toHaveLength(0);
});
