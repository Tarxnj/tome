import { Type, type Static } from "typebox";

const title = Type.String({ minLength: 1, maxLength: 96, pattern: "\\S" });
const text = Type.String({ minLength: 1, maxLength: 10000, pattern: "\\S" });
const id = Type.String({ minLength: 1, maxLength: 64 });
const current = { id, revision: Type.Integer({ minimum: 1 }) };
const strict = { additionalProperties: false };
const access = Type.Enum(["private", "read", "edit", "selected"]);
const grant = Type.Enum(["none", "read", "edit", "blocked"]);
export const NoteChangeSchema = Type.Union([
	Type.Object({ action: Type.Literal("create"), title }, strict),
	Type.Object({ ...current, action: Type.Literal("rename"), title }, strict),
	Type.Object({ ...current, action: Type.Literal("delete") }, strict),
	Type.Object({ ...current, action: Type.Literal("access"), access }, strict),
	Type.Object({ ...current, action: Type.Literal("grant"), member: id, access: grant }, strict),
	Type.Object({ ...current, action: Type.Literal("add"), text }, strict),
	Type.Object({ ...current, action: Type.Literal("edit"), note: id, text }, strict),
	Type.Object(
		{ ...current, action: Type.Literal("move"), note: id, index: Type.Integer({ minimum: 0, maximum: 99 }) },
		strict,
	),
	Type.Object({ ...current, action: Type.Literal("remove"), note: id }, strict),
]);
export type NoteChange = Static<typeof NoteChangeSchema>;
export const NoteSchema = Type.Object({
	id: Type.String(),
	text: Type.String(),
	author: Type.String(),
	updatedAt: Type.String(),
});
export type Note = Static<typeof NoteSchema>;

export const NoteGroupSchema = Type.Object({
	id: Type.String(),
	title: Type.String(),
	revision: Type.Number(),
	access: access,
	members: Type.Optional(Type.Array(Type.Object({ id: Type.String(), name: Type.String(), access: grant }))),
	notes: Type.Array(NoteSchema),
});
export type NoteGroup = Static<typeof NoteGroupSchema>;
