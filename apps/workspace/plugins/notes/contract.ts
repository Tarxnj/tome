import { Type, type Static } from "typebox";

import { DocumentSummarySchema, documentAgent, documentTitle as title } from "./document-contract.js";
const text = Type.String({ minLength: 1, maxLength: 10000, pattern: "\\S" });
const id = Type.String({ minLength: 1, maxLength: 64 });
const current = { id, revision: Type.Integer({ minimum: 1 }) };
const existing = { ...current, document: id };
const audience = Type.Optional(Type.String({ pattern: "^[a-f0-9]{64}$" }));
const strict = { additionalProperties: false };
const access = Type.Enum(["private", "read", "edit", "selected"]);
const grant = Type.Enum(["none", "read", "edit", "blocked"]);
export const NoteChangeSchema = Type.Union([
	Type.Object(
		{
			action: Type.Literal("new-document"),
			title,
			kind: DocumentSummarySchema.properties.kind,
			group: Type.Optional(Type.Object(current, strict)),
		},
		strict,
	),
	Type.Object({ ...existing, action: Type.Literal("rename-document"), title }, strict),
	Type.Object({ ...existing, action: Type.Literal("document-access"), agent: documentAgent }, strict),
	Type.Object({ ...existing, action: Type.Literal("remove-document"), version: Type.Integer({ minimum: 0 }) }, strict),
	Type.Object({ action: Type.Literal("create"), title }, strict),
	Type.Object({ ...current, action: Type.Literal("rename"), title }, strict),
	Type.Object({ ...current, action: Type.Literal("delete") }, strict),
	Type.Object({ ...current, action: Type.Literal("access"), access }, strict),
	Type.Object({ ...current, action: Type.Literal("grant"), member: id, access: grant }, strict),
	Type.Object(
		{
			...current,
			action: Type.Literal("add"),
			text,
			audience,
			localId: Type.Optional(
				Type.String({ pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$" }),
			),
		},
		strict,
	),
	Type.Object({ ...current, action: Type.Literal("edit"), note: id, text, audience }, strict),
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
	audience,
	members: Type.Optional(Type.Array(Type.Object({ id: Type.String(), name: Type.String(), access: grant }))),
	notes: Type.Array(NoteSchema),
	documents: Type.Optional(Type.Array(DocumentSummarySchema)),
});
export type NoteGroup = Static<typeof NoteGroupSchema>;

/** Shared by the host, the owner workspace and the guest view. */
export const notesContract = {
	view: Type.Array(NoteGroupSchema),
	change: NoteChangeSchema,
	result: Type.Union([NoteGroupSchema, Type.Object({ id: Type.String(), document: Type.Optional(id) }, strict)]),
};
