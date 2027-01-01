import { Type, type Static } from "typebox";
import { StepTimingSchema } from "./diagnostics.js";
import { AgentIdSchema } from "../agents/contract.js";

const opaque = Type.String({ pattern: "^[a-f0-9]{16}$", maxLength: 16 });
const channel = Type.String({ pattern: "^[A-Za-z0-9_-]{1,96}$", maxLength: 96 });
const time = Type.Integer({ minimum: 0, maximum: 8640000000000000 });
const count = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const waitFrom = Type.String({ pattern: "^[1-9][0-9]{0,13}$", maxLength: 14 });
export const TaskPageSchema = Type.Object(
	{
		after: Type.Optional(opaque),
		focus: Type.Optional(opaque),
		waitFrom: Type.Optional(waitFrom),
		stepBefore: Type.Optional(waitFrom),
		related: Type.Optional(opaque),
	},
	{ additionalProperties: false },
);
export type TaskPage = Static<typeof TaskPageSchema>;

export const PendingWaitSchema = Type.Object(
	{
		kind: Type.Enum([
			"approval",
			"signal",
			"timer",
			"children",
			"retry",
			"worker",
			"capacity",
			"suspended",
			"unknown",
		]),
		step: Type.Optional(opaque),
		at: Type.Optional(time),
	},
	{ additionalProperties: false },
);
export const PendingTaskSchema = Type.Object(
	{
		id: opaque,
		channelId: channel,
		agentId: AgentIdSchema,
		profileId: AgentIdSchema,
		status: Type.Enum(["queued", "running", "suspended", "completing"]),
		parent: Type.Optional(opaque),
		children: Type.Array(opaque, { maxItems: 20 }),
		dependencies: Type.Array(opaque, { maxItems: 20 }),
		waits: Type.Array(PendingWaitSchema, { maxItems: 8 }),
		nextWait: Type.Optional(waitFrom),
		lastStep: Type.Optional(opaque),
		journal: Type.Optional(
			Type.Object(
				{
					entries: Type.Array(
						Type.Object(
							{
								id: opaque,
								activity: StepTimingSchema.properties.activity,
								outcome: StepTimingSchema.properties.outcome,
								at: time,
							},
							{ additionalProperties: false },
						),
						{ maxItems: 20 },
					),
					nextBefore: Type.Optional(waitFrom),
				},
				{ additionalProperties: false },
			),
		),
		checkpointWarning: Type.Optional(
			Type.Object({ firstStep: count, lastStep: count }, { additionalProperties: false }),
		),
		lastActivity: Type.Optional(StepTimingSchema.properties.activity),
		startedAt: Type.Optional(time),
		leaseUntil: Type.Optional(time),
		reclaims: count,
		steps: count,
		hasMoreLinks: Type.Boolean(),
		updatedAt: time,
	},
	{ additionalProperties: false },
);
export const PendingWorkSchema = Type.Object(
	{
		tasks: Type.Array(PendingTaskSchema, { maxItems: 100 }),
		truncated: Type.Boolean(),
		nextAfter: Type.Optional(opaque),
		summary: Type.Object(
			{
				queued: count,
				running: count,
				suspended: count,
				completing: count,
				databaseBytes: Type.Optional(count),
				walBytes: Type.Optional(count),
			},
			{ additionalProperties: false },
		),
		at: time,
	},
	{ additionalProperties: false },
);
export type PendingWait = Static<typeof PendingWaitSchema>;
export type PendingTask = Static<typeof PendingTaskSchema>;
export type PendingWork = Static<typeof PendingWorkSchema>;
