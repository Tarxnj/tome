import { defineObject, objectHistory, provideObject } from "@tome/kit/objects";
import { ProcessTotals, SessionReport, SessionInfo, type ProcessSample } from "@tome/kit/protocol";
import { sampleProcess } from "@tome/kit/workers";
import { workerActivity } from "@tome/shared";
import { Type } from "typebox";
import { canAdministerWorkspace, type AppContext, type HostSession } from "../../../src/extensions/app-registry.js";

const worker = Type.Object(
	{ ...SessionInfo.properties, sample: Type.Optional(ProcessTotals) },
	{ additionalProperties: false },
);
const pool = Type.Object({ ...SessionReport.properties, workers: Type.Array(worker) }, { additionalProperties: false });
const initial = defineObject({
	...workerActivity,
	version: 1,
	view: Type.Object(
		{
			host: ProcessTotals,
			pool: Type.Union([pool, Type.Null()]),
			at: workerActivity.view.properties.at,
		},
		{ additionalProperties: false },
	),
});

function totals({ pid, rss, heap, cpuMs, uptimeMs }: ProcessSample) {
	return { pid, rss, heap, cpuMs, uptimeMs };
}
const versions = objectHistory(initial).next(workerActivity, {
	view: ({ host, pool, at }) => ({
		host: totals(host),
		at,
		pool: pool && {
			...pool,
			workers: pool.workers.map(({ sample, ...info }) => (sample ? { ...info, sample: totals(sample) } : info)),
		},
	}),
});

export function workerReport(runtime: AppContext["runtime"]) {
	return versions.serve(
		provideObject<typeof workerActivity, HostSession>(workerActivity, {
			allow: ({ principal }) => canAdministerWorkspace(principal),
			open: () => ({
				read: async (signal) => ({
					pool: await runtime.inspectWorkers(signal),
					host: sampleProcess(),
					at: Date.now(),
				}),
				methods: {},
			}),
		}),
	);
}
