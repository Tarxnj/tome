import { Type, type Static } from "typebox";
export { decodeEvent } from "./event-data.ts";

export const ModuleAction = Type.Enum(["install", "update", "enable", "disable", "rollback", "remove"]);
export type ModuleAction = Static<typeof ModuleAction>;
export const ModuleRevision = Type.String({ pattern: "^[a-f0-9]{64}$" });
/** An installed file a worker has successfully loaded into its active registry. */
export const LoadedModule = Type.Object(
	{ id: ModuleRevision, revision: ModuleRevision },
	{ additionalProperties: false },
);
export type LoadedModule = Static<typeof LoadedModule>;
export const ModuleRequest = Type.Object(
	{
		id: Type.String(),
		action: ModuleAction,
		sourceRevision: Type.Optional(ModuleRevision),
		lastChange: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	},
	{ additionalProperties: false },
);
export type ModuleRequest = Static<typeof ModuleRequest>;
export const ModuleFailure = Type.Enum(["source", "stale", "validation", "activation", "save"]);
export type ModuleFailure = Static<typeof ModuleFailure>;
export const ModuleChange = Type.Object({
	number: Type.Integer({ minimum: 1 }),
	at: Type.Integer(),
	action: ModuleAction,
	outcome: Type.Enum(["applied", "failed"]),
	revision: Type.Optional(ModuleRevision),
	version: Type.Optional(Type.String()),
	failure: Type.Optional(ModuleFailure),
	reason: Type.Optional(Type.String()),
});
export type ModuleChange = Static<typeof ModuleChange>;

export const successResponse = Type.Object({ ok: Type.Literal(true) });

const nonnegative = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
export const ProcessTotals = Type.Object(
	{ pid: nonnegative, rss: nonnegative, heap: nonnegative, cpuMs: nonnegative, uptimeMs: nonnegative },
	{ additionalProperties: false },
);
const runtimeName = Type.String({ pattern: "^[a-zA-Z0-9_.+-]{1,96}$" });
export const ProcessSample = Type.Object(
	{
		...ProcessTotals.properties,
		heapTotal: Type.Optional(nonnegative),
		external: Type.Optional(nonnegative),
		node: Type.Optional(runtimeName),
		platform: Type.Optional(runtimeName),
		arch: Type.Optional(runtimeName),
	},
	{ additionalProperties: false },
);
export type ProcessSample = Static<typeof ProcessSample>;
export const SessionInfo = Type.Object(
	{
		id: nonnegative,
		phase: Type.Enum(["queued", "starting", "running", "idle", "stopping", "recovering"]),
		since: nonnegative,
		sample: Type.Optional(ProcessSample),
	},
	{ additionalProperties: false },
);
export const SessionReport = Type.Object(
	{
		capacity: nonnegative,
		updating: Type.Boolean(),
		workers: Type.Array(SessionInfo),
	},
	{ additionalProperties: false },
);
export type SessionReport = Static<typeof SessionReport>;
