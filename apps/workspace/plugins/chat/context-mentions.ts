import { Type, type Static } from "typebox";
import { BoardRegionSchema } from "../notes/board-contract.js";
import { DocumentLinkSchema, DocumentPassageSchema } from "../notes/document-contract.js";

export const mentionLimit = 6;
const subject = {
	id: Type.String({ minLength: 1, maxLength: 128 }),
	name: Type.String({ minLength: 1, maxLength: 512 }),
};
const extension = {
	...subject,
	kind: Type.Literal("Extension"),
	source: Type.String({ pattern: "^[a-z][a-z0-9-]{0,63}$" }),
	revision: Type.String({ pattern: "^[0-9a-f]{64}$" }),
	includesImage: Type.Boolean(),
};
export const ExtensionSuggestionSchema = Type.Object(extension, { additionalProperties: false });
export type ExtensionSuggestion = Static<typeof ExtensionSuggestionSchema>;

/** Offset into the editor or submitted text, in UTF-16 code units. */
const start = Type.Integer({ minimum: 0 });
export const ContextMentionsSchema = Type.Array(
	Type.Union([
		Type.Object(
			{ ...subject, kind: Type.Enum(["Profile", "Chat", "Project", "Subagent"]), start },
			{ additionalProperties: false },
		),
		Type.Object({ ...extension, start }, { additionalProperties: false }),
		Type.Object(
			{
				kind: Type.Literal("Board"),
				id: DocumentLinkSchema.properties.id,
				name: DocumentLinkSchema.properties.title,
				version: DocumentLinkSchema.properties.version,
				region: BoardRegionSchema,
				start,
			},
			{ additionalProperties: false },
		),
		Type.Object(
			{
				id: DocumentLinkSchema.properties.id,
				name: DocumentLinkSchema.properties.title,
				version: DocumentLinkSchema.properties.version,
				kind: Type.Literal("Passage"),
				passage: DocumentPassageSchema,
				start,
			},
			{ additionalProperties: false },
		),
	]),
	{ maxItems: mentionLimit },
);
export type ContextMention = Static<typeof ContextMentionsSchema>[number];

export function mentionName(value: string) {
	return value
		.replace(/\s+/gu, " ")
		.trim()
		.replace(/(^|\s)@/gu, "$1＠");
}

export function mentionLabel({ name, kind, source }: { name: string; kind: string; source?: string }) {
	const title = name.startsWith("/") ? `“${name}”` : name;
	return `${title} (${source ?? kind.toLowerCase()})`;
}
