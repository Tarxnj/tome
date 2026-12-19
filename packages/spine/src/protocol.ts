import { Type, type Static, type TSchema } from "typebox";
import { Check } from "typebox/value";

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

/** Decode a JSON event at the network boundary. Ignore malformed or unknown events. */
export function decodeEvent<S extends TSchema>(schema: S, data: unknown): Static<S> | undefined {
	if (typeof data !== "string") return;
	let value: unknown;
	try {
		value = JSON.parse(data);
	} catch {
		return;
	}
	return Check(schema, value) ? value : undefined;
}

export const successResponse = Type.Object({ ok: Type.Literal(true) });
