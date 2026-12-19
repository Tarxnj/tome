import { Type, type Static } from "typebox";

const opaqueId = Type.String({ pattern: "^[a-f0-9]{16}$", maxLength: 16 });
const integer = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
export const StepTimingSchema = Type.Object(
	{
		run: opaqueId,
		step: opaqueId,
		activity: Type.Enum([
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
export type DiagnosticsReport = Static<typeof DiagnosticsSchema>;
