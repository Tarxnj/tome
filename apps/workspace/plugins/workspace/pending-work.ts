import { Type, type Static } from "typebox";
import { AgentIdSchema } from "../agents/contract.js";

const opaque = Type.String({ pattern: "^[a-f0-9]{16}$", maxLength: 16 });
const channel = Type.String({ pattern: "^[A-Za-z0-9_-]{1,96}$", maxLength: 96 });
const time = Type.Integer({ minimum: 0, maximum: 8640000000000000 });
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
		lastStep: Type.Optional(opaque),
		updatedAt: time,
	},
	{ additionalProperties: false },
);
export const PendingWorkSchema = Type.Object(
	{
		tasks: Type.Array(PendingTaskSchema, { maxItems: 100 }),
		truncated: Type.Boolean(),
		at: time,
	},
	{ additionalProperties: false },
);
export type PendingWait = Static<typeof PendingWaitSchema>;
export type PendingTask = Static<typeof PendingTaskSchema>;
export type PendingWork = Static<typeof PendingWorkSchema>;
