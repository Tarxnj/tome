import { Type, type Static } from "typebox";
import { ProjectAccessSchema } from "../agents/contract.js";

export const remoteTransferLimit = 8 * 1024 * 1024;

const name = Type.String({ maxLength: 40, pattern: "^[^\\p{Cc}\\p{Cf}]*$" });
export const OpenForwardSchema = Type.Object(
	{
		machine: Type.String(),
		port: Type.Integer({ minimum: 1, maximum: 65535 }),
		name: Type.Optional(name),
	},
	{ additionalProperties: false },
);
export const RenameForwardSchema = Type.Object({ name }, { additionalProperties: false });

export const AgentWorkSchema = Type.Union([
	Type.Literal("all"),
	Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 256, uniqueItems: true }),
]);
export type AgentWork = Static<typeof AgentWorkSchema>;
export const MachineWorkSchema = Type.Object(
	{
		machine: Type.String({ minLength: 1 }),
		projects: Type.Optional(ProjectAccessSchema),
		agents: AgentWorkSchema,
		revision: Type.Integer({ minimum: 0 }),
	},
	{ additionalProperties: false },
);
export const MachineListSchema = Type.Object({
	work: Type.Record(Type.String(), Type.Omit(MachineWorkSchema, ["machine"])),
	machines: Type.Array(Type.String()),
	workspaces: Type.Array(Type.String()),
	forwards: Type.Array(
		Type.Object({ machine: Type.String(), remote: Type.Number(), port: Type.Number(), name: Type.String() }),
	),
});
export type MachineList = Static<typeof MachineListSchema>;
