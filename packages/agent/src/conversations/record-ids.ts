/** A numeric store ID branded by record kind. Use the matching constructor at a JSON boundary. */
export type Id<Tag extends string> = number & { readonly __idBrand: Tag };
/** Identifies a saved conversation within a store. */
export type ConversationId = Id<"conversation">;
/** Identifies an individual entry and can mark the position of a fork. */
export type EntryId = Id<"entry">;
/** Identifies an accepted request even when several requests share a run. */
export type SubmissionId = Id<"submission">;

function isRecordId<Tag extends string>(value: unknown): value is Id<Tag> {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Check the numeric representation. Only the selected record kind is proven. */
export function idFromNumber<T extends Id<string>>(value: number): Id<T["__idBrand"]> {
	if (!isRecordId<T["__idBrand"]>(value)) throw new RangeError(`Invalid id: ${value}`);
	return value;
}

/** Validate a numeric conversation ID read from an external source. */
export function conversationId(value: number): ConversationId {
	return idFromNumber<ConversationId>(value);
}

/** Validate a numeric history ID before looking up an entry. */
export function entryId(value: number): EntryId {
	return idFromNumber<EntryId>(value);
}

/** Validate a numeric request ID before looking up its settlement. */
export function submissionId(value: number): SubmissionId {
	return idFromNumber<SubmissionId>(value);
}

/** Prevent distinct keys from becoming the same text when encoded by a database driver. */
export function validateStorageKey(value: string, field: string): void {
	if (typeof value !== "string" || !value.length || value.includes("\0") || !value.isWellFormed())
		throw new TypeError(`${field} must be non-empty Unicode text without NUL`);
}
