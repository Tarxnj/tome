import { Type, type Static } from "typebox";
export { decodeEvent } from "./event-data.ts";

export const ModuleAction = Type.Enum(["install", "update", "enable", "disable", "rollback", "remove"]);
export type ModuleAction = Static<typeof ModuleAction>;
export const ModuleRevision = Type.String({ pattern: "^[a-f0-9]{64}$" });
export const ModuleChange = Type.Object({
	number: Type.Integer({ minimum: 1 }),
	at: Type.Integer(),
	action: ModuleAction,
	outcome: Type.Enum(["applied", "failed"]),
	revision: Type.Optional(ModuleRevision),
	version: Type.Optional(Type.String()),
	reason: Type.Optional(Type.String()),
});
export type ModuleChange = Static<typeof ModuleChange>;

export const successResponse = Type.Object({ ok: Type.Literal(true) });
