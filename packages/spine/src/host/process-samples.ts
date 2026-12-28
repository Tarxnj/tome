import { raceWithAbort } from "../platform.ts";
import { Type } from "typebox";
import { ProcessSample } from "../transport/protocol.ts";
import {
	type ObjectChannel,
	ObjectHost,
	connectObjects,
	defineObject,
	openObject,
	provideObject,
	serveObjects,
	ObjectUnavailable,
} from "../objects/index.ts";

/** Capture only process totals. No command lines, file paths or environment variables. */
export function sampleProcess(): ProcessSample {
	const { rss, heapUsed } = process.memoryUsage();
	const { system, user } = process.cpuUsage();
	return {
		pid: process.pid,
		rss,
		heap: heapUsed,
		cpuMs: Math.round((system + user) / 1000),
		uptimeMs: Math.round(process.uptime() * 1000),
	};
}
const totals = defineObject({ name: "worker.process", version: 1, key: Type.Null(), view: ProcessSample, methods: {} });

/** Serve on the private IPC channel to the parent process only. */
export function serveProcessSamples(channel: ObjectChannel) {
	const service = provideObject(totals, { allow: () => true, open: () => ({ read: sampleProcess, methods: {} }) });
	const host = new ObjectHost([service], { limit: 4 });
	const link = host.connect(null);
	serveObjects(link, channel);
	link.signal.addEventListener(
		"abort",
		() => {
			void host.close();
		},
		{ once: true },
	);
	return link.close;
}

/** Coalesce concurrent probes so every mounted viewer shares one short-lived read. */
export function connectProcessSamples(channel: ObjectChannel) {
	const link = connectObjects(channel);
	let current: { stop: AbortController; waiters: number; result: Promise<ProcessSample> } | undefined;
	async function sample(signal: AbortSignal) {
		const ref = await openObject(link, totals, null, { signal });
		try {
			const snapshot = ref.getSnapshot();
			if (snapshot.status !== "ready") throw new ObjectUnavailable();
			return snapshot.value;
		} finally {
			await ref.release();
		}
	}
	return {
		inspect(signal: AbortSignal) {
			signal.throwIfAborted();
			if (!current) {
				const stop = new AbortController();
				current = { stop, waiters: 0, result: Promise.resolve().then(() => sample(stop.signal)) };
			}
			const batch = current;
			batch.waiters++;
			return raceWithAbort(batch.result, signal).finally(() => {
				if (--batch.waiters === 0) {
					current = undefined;
					batch.stop.abort();
				}
			});
		},
		close: link.close,
	};
}
