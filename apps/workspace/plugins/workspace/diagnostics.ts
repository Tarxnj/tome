import { defineObject } from "@tome/spine/objects";
import { ProcessSample, SessionReport } from "@tome/spine/protocol";
import { Type, type Static } from "typebox";

const opaqueId = Type.String({ pattern: "^[a-f0-9]{16}$", maxLength: 16 });
const integer = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
export const StepTimingSchema = Type.Object(
	{
		run: opaqueId,
		trace: Type.Optional(opaqueId),
		span: Type.Optional(opaqueId),
		parent: Type.Optional(opaqueId),
		step: opaqueId,
		activity: Type.Enum([
			"Submit",
			"Model",
			"Tool",
			"Tool access",
			"Prepare",
			"Finish",
			"Wait for model",
			"Read queue",
			"Check signals",
			"Yield",
			"Save result",
			"After run",
			"After tools",
			"Cancel",
			"Choose context",
			"Summarize",
			"Save summary",
			"Summary cleanup",
			"Agent step",
		]),
		attempt: integer,
		elapsedMs: integer,
		at: Type.Integer({ minimum: 0, maximum: 8640000000000000 }),
		outcome: Type.Enum(["ok", "error"]),
	},
	{ additionalProperties: false },
);
export type StepTiming = Static<typeof StepTimingSchema>;
export const DiagnosticsChangeSchema = Type.Object({ enabled: Type.Boolean() }, { additionalProperties: false });
export const DiagnosticsSchema = Type.Object(
	{
		enabled: Type.Boolean(),
		count: integer,
		entries: Type.Array(StepTimingSchema, { maxItems: 50 }),
	},
	{ additionalProperties: false },
);
export const TraceSummarySchema = Type.Object(
	{
		trace: opaqueId,
		at: integer,
		elapsedMs: integer,
		steps: integer,
		failures: integer,
		retries: integer,
	},
	{ additionalProperties: false },
);
export type TraceSummary = Static<typeof TraceSummarySchema>;
export const TraceListSchema = Type.Array(TraceSummarySchema, { maxItems: 1000 });
export const TraceEntriesSchema = Type.Array(StepTimingSchema, { maxItems: 1000 });
export const workerActivity = defineObject({
	name: "workspace.workers",
	version: 1,
	key: Type.Literal("local"),
	view: Type.Object(
		{ host: ProcessSample, pool: Type.Union([SessionReport, Type.Null()]), at: integer },
		{ additionalProperties: false },
	),
	methods: {},
});
export type WorkerActivity = Static<typeof workerActivity.view>;
