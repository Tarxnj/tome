import { requireStored } from "./require-stored.ts";
import { checkedUsage, copyMetadata } from "./record-validation.ts";
import { isArchivedConversation } from "./history-validation.ts";
import { cloneJson, copyJson, isRecord, type JsonValue } from "@tome/kit/json";
import { AGENT_STATE_NS, PROVIDER_STATE_NS } from "../agents/resolve-agent.ts";
import {
	conversationId as parseConversationId,
	entryId as parseEntryId,
	validateStorageKey,
	type ConversationId,
	type EntryId,
} from "../conversations/record-ids.ts";
import type {
	ConversationRecord,
	Cursor,
	EntryDraft,
	EntryRecord,
	UsageState,
} from "../conversations/conversation-records.ts";
import type { ConversationStore } from "./conversation-store.ts";

/** Format identifier used to recognize a conversation archive. */
export const TOME_STORE_ARCHIVE_FORMAT = "tome-store-archive-v1" as const;

/** A saved state namespace included in an archive. */
export type ArchivedConversationState = {
	readonly namespace: string;
	readonly value: JsonValue;
};

/** Conversation data and associated history captured for export. */
export type ArchivedConversation = {
	readonly conversation: ConversationRecord;
	readonly entries: readonly EntryRecord[];
	readonly state: readonly ArchivedConversationState[];
	readonly usage: UsageState;
};

/** Versioned conversation data exchanged between stores. */
export type TomeStoreArchiveV1 = {
	readonly format: typeof TOME_STORE_ARCHIVE_FORMAT;
	readonly version: 1;
	readonly exportedAt: number;
	readonly checksum: string;
	readonly conversations: readonly ArchivedConversation[];
};

/** Choose conversations and additional state namespaces to include. */
export type ExportConversationStoreOptions = {
	/** Export these conversations and their ancestors. Omit for all conversations or pass an empty array for none. */
	readonly conversationIds?: readonly ConversationId[];
	/** Additional state namespaces to include alongside those discovered via `listStateNamespaces`. */
	readonly stateNamespaces?: readonly string[];
	/** Clock override for `exportedAt`. */
	readonly now?: () => number;
};

/** Control the idempotency prefix used to recognize a repeated import. */
export type ImportConversationStoreOptions = {
	/**
	 * Idempotency key prefix used when writing conversations, entries, state, and usage.
	 * Defaults to the computed checksum of the conversations, even when verification is disabled.
	 */
	readonly idempotencyPrefix?: string;
	/** Verify SHA-256 archive integrity checksum before importing. Defaults to `true`. */
	readonly verifyChecksum?: boolean;
};

/** Import counts and the mapping from source to destination conversation IDs. */
export type ImportConversationStoreResult = {
	readonly importedConversations: number;
	readonly importedEntries: number;
	readonly skippedExisting: number;
	/** Mapping from original archive ConversationId (as string) to imported ConversationId in destination store. */
	readonly idMap: Readonly<Record<string, ConversationId>>;
};

async function sha256Hex(input: string): Promise<string> {
	const bytes = new TextEncoder().encode(input);
	const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compute the digest used for archive integrity checks and repeat imports. */
export async function computeArchiveChecksum(conversations: readonly ArchivedConversation[]): Promise<string> {
	return sha256Hex(JSON.stringify(conversations));
}

async function listAllConversations(store: ConversationStore): Promise<ConversationRecord[]> {
	const all: ConversationRecord[] = [];
	let cursor: Cursor | undefined;
	for (;;) {
		const page = await store.listConversations(250, cursor);
		all.push(...page.items);
		if (page.next === undefined) break;
		cursor = page.next;
	}
	return all;
}

async function listOwnEntries(store: ConversationStore, conversationId: ConversationId): Promise<EntryRecord[]> {
	const own: EntryRecord[] = [];
	let cursor: Cursor | undefined;
	for (;;) {
		const page = await store.scanEntries({ conversationId, order: "ascending" }, 500, cursor);
		for (const entry of page.items) {
			if (entry.conversationId === conversationId) own.push(entry);
		}
		if (page.next === undefined) break;
		cursor = page.next;
	}
	return own;
}

/**
 * Export conversations, entries, state namespaces, and token usage from any `ConversationStore`
 * into a checksummed, portable `TomeStoreArchiveV1` object.
 */
export async function exportConversationStore(
	store: ConversationStore,
	options: ExportConversationStoreOptions = {},
): Promise<TomeStoreArchiveV1> {
	const { conversationIds, stateNamespaces, now = Date.now } = options;
	const queue = conversationIds === undefined ? undefined : [...conversationIds];
	const defaultNamespaces = [AGENT_STATE_NS, PROVIDER_STATE_NS, ...(stateNamespaces ?? [])];
	const exportedAt = now();
	let selected: ConversationRecord[] = [];
	if (queue !== undefined) {
		const seen = new Set<ConversationId>();
		for (const id of queue) {
			if (seen.has(id)) continue;
			const conv = await store.getConversation(id);
			if (!conv) continue;
			seen.add(id);
			selected.push(conv);
			if (conv.parentId !== undefined && !seen.has(conv.parentId)) {
				queue.push(conv.parentId);
			}
		}
		selected.sort((a, b) => a.id - b.id);
	} else {
		selected = await listAllConversations(store);
	}

	const archived: ArchivedConversation[] = [];
	for (const conv of selected) {
		const entries = await listOwnEntries(store, conv.id);
		const discovered = store.listStateNamespaces ? await store.listStateNamespaces(conv.id) : [];
		const namespaces = [...new Set([...discovered, ...defaultNamespaces])].sort();
		const state: ArchivedConversationState[] = [];
		for (const namespace of namespaces) {
			const val = await store.getState(conv.id, namespace);
			if (val !== undefined) {
				state.push({ namespace, value: copyJson(val, { omitUndefinedProperties: true }) });
			}
		}
		const usage = await store.getUsage(conv.id);
		archived.push({
			conversation: conv,
			entries,
			state,
			usage,
		});
	}

	const archive = checkedArchive({
		format: TOME_STORE_ARCHIVE_FORMAT,
		version: 1,
		exportedAt,
		checksum: await computeArchiveChecksum(archived),
		conversations: archived,
	});
	validatedImportOrder(archive.conversations);
	return archive;
}

/** Encode the archive as one JSON document, optionally indented. */
export function serializeStoreArchive(archive: TomeStoreArchiveV1, options?: { readonly pretty?: boolean }): string {
	return JSON.stringify(archive, null, options?.pretty ? 2 : undefined);
}

/** Encode the archive as newline-delimited JSON. */
export function serializeStoreArchiveJsonl(archive: TomeStoreArchiveV1): string {
	const lines: string[] = [
		JSON.stringify({
			type: "header",
			format: archive.format,
			version: archive.version,
			exportedAt: archive.exportedAt,
			checksum: archive.checksum,
		}),
	];
	for (const conversation of archive.conversations) {
		lines.push(JSON.stringify({ type: "conversation", conversation }));
	}
	return `${lines.join("\n")}\n`;
}

/** Decode a line-oriented conversation archive. */
export function parseStoreArchiveJsonl(text: string): TomeStoreArchiveV1 {
	const lines = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	const [headerLine] = lines;
	if (headerLine === undefined) throw new Error("Empty tome store JSONL archive");
	const header: unknown = JSON.parse(headerLine);
	if (
		!isRecord(header) ||
		typeof header.exportedAt !== "number" ||
		!Number.isFinite(header.exportedAt) ||
		typeof header.checksum !== "string" ||
		header.type !== "header" ||
		header.format !== TOME_STORE_ARCHIVE_FORMAT ||
		header.version !== 1
	) {
		throw new Error("Invalid tome store JSONL archive header");
	}
	const conversations: ArchivedConversation[] = [];
	for (const [i, line] of lines.entries()) {
		if (!i) continue;
		const row: unknown = JSON.parse(line);
		if (!isRecord(row) || row.type !== "conversation" || !isArchivedConversation(row.conversation)) {
			throw new Error(`Invalid tome store JSONL record at line ${i + 1}`);
		}
		conversations.push(row.conversation);
	}
	return {
		format: TOME_STORE_ARCHIVE_FORMAT,
		version: 1,
		exportedAt: header.exportedAt,
		checksum: header.checksum,
		conversations,
	};
}

/** Parse either a standard JSON or line-delimited JSONL tome store archive. */
export function parseStoreArchive(text: string): TomeStoreArchiveV1 {
	const trimmed = text.trim();
	if (!trimmed) throw new Error("Empty tome store archive");
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		return parseStoreArchiveJsonl(trimmed);
	}
	if (isRecord(parsed) && parsed.type === "header") return parseStoreArchiveJsonl(trimmed);
	return checkedArchive(parsed);
}

function checkedArchive(parsed: unknown): TomeStoreArchiveV1 {
	if (!isRecord(parsed) || parsed.format !== TOME_STORE_ARCHIVE_FORMAT || parsed.version !== 1)
		throw new Error(`Unsupported tome store archive format (expected ${TOME_STORE_ARCHIVE_FORMAT})`);
	const { conversations, checksum, exportedAt } = parsed;
	if (!Array.isArray(conversations)) throw new Error("Archive conversations must be an array");
	if (typeof exportedAt !== "number" || !Number.isFinite(exportedAt) || typeof checksum !== "string")
		throw new Error("Invalid archive header");
	if (!conversations.every(isArchivedConversation)) throw new Error("Invalid conversation in archive");
	return { format: TOME_STORE_ARCHIVE_FORMAT, version: 1, conversations, exportedAt, checksum };
}

// A branch inherits only the prefix ending at its fork. Follow those prefixes without copying every ancestor.
function checkArchiveReferences(ordered: readonly ArchivedConversation[]) {
	type Position = { owner: ConversationId; index: number };
	const entries = new Map<EntryId, Position>(),
		forks = new Map<ConversationId, Position>();
	function visible(from: ConversationId, target: EntryId): Position {
		const entry = entries.get(target);
		if (entry?.owner === from) return entry;
		for (let tip = forks.get(from); tip; tip = forks.get(tip.owner)) {
			if (entry?.owner === tip.owner && entry.index <= tip.index) return entry;
		}
		throw new Error(`Archive conversation ${from} references unavailable entry ${target}`);
	}
	for (const item of ordered) {
		const { id, parentId, forkAtEntryId } = item.conversation;
		if (parentId !== undefined && forkAtEntryId !== undefined) forks.set(id, visible(parentId, forkAtEntryId));
		let tail = forkAtEntryId;
		for (const [index, entry] of item.entries.entries()) {
			validateStorageKey(entry.kind, "Entry kind");
			if (entries.has(entry.id)) throw new Error(`Duplicate entry ${entry.id} in archive`);
			if (tail !== undefined && entry.id < tail)
				throw new Error(`Archive conversation ${id} has out-of-order entry ${entry.id}`);
			if (entry.head !== undefined && entry.head !== entry.id) visible(id, entry.head);
			for (const edit of entry.edits ?? []) visible(id, edit.target);
			entries.set(entry.id, { owner: id, index });
			tail = entry.id;
		}
	}
}

export function validatedImportOrder(conversations: readonly ArchivedConversation[]): ArchivedConversation[] {
	const byId = new Map<ConversationId, ArchivedConversation>();

	for (const item of conversations) {
		const { id } = item.conversation;
		if (byId.has(id)) throw new Error(`Duplicate conversation ${id} in archive`);
		byId.set(id, item);
		const namespaces = new Set<string>();
		for (const { namespace } of item.state) {
			validateStorageKey(namespace, "State namespace");
			if (namespaces.has(namespace)) throw new Error(`Duplicate state namespace in archive conversation ${id}`);
			namespaces.add(namespace);
		}
		for (const bucket of [item.usage.models, item.usage.tools]) {
			for (const [key, usage] of Object.entries(bucket)) {
				validateStorageKey(key, "Usage key");
				checkedUsage(usage);
			}
		}
	}
	const visited = new Set<ConversationId>();
	const ordered: ArchivedConversation[] = [];
	for (const item of conversations) {
		if (visited.has(item.conversation.id)) continue;
		const path = new Set<ConversationId>();
		const chain: ArchivedConversation[] = [];
		let next: ArchivedConversation | undefined = item;
		while (next && !visited.has(next.conversation.id)) {
			const { id, parentId }: ConversationRecord = next.conversation;
			if (path.has(id)) throw new Error(`Cyclic conversation fork reference involving conversation ${id}`);
			path.add(id);
			chain.push(next);
			if (parentId === undefined) break;
			next = byId.get(parentId);
			if (!next) throw new Error(`Incomplete archive fork for conversation ${id}`);
		}
		for (const ancestor of chain.reverse()) {
			visited.add(ancestor.conversation.id);
			ordered.push(ancestor);
		}
	}
	checkArchiveReferences(ordered);
	return ordered;
}

/**
 * Import a checksummed `TomeStoreArchiveV1` archive into any `ConversationStore`.
 * Preserves fork lineage, entry head markers, context edits, state namespaces, and token usage.
 * Safe to re-run with the same `idempotencyPrefix` (defaults to the computed checksum of the conversations).
 */
export async function importConversationStore(
	store: ConversationStore,
	source: TomeStoreArchiveV1,
	{ verifyChecksum = true, idempotencyPrefix }: ImportConversationStoreOptions = {},
): Promise<ImportConversationStoreResult> {
	const archive = checkedArchive(cloneJson(source));
	const computedChecksum = await computeArchiveChecksum(archive.conversations);
	if (verifyChecksum && archive.checksum !== computedChecksum)
		throw new Error(`Archive checksum mismatch: expected ${computedChecksum}, got ${archive.checksum}`);
	const prefix = idempotencyPrefix ?? `archive:${computedChecksum}`;
	const ordered = validatedImportOrder(archive.conversations);
	const convIdMap = new Map<ConversationId, ConversationId>();
	const entryIdMap = new Map<EntryId, EntryId>();
	async function restoredConversation(value: number) {
		const id = parseConversationId(value);
		requireStored(await store.getConversation(id), "restored conversation");
		return id;
	}
	function mappedEntry(entry: EntryId): EntryId {
		const id = entryIdMap.get(entry);
		if (id === undefined) throw new Error(`Missing restored archive entry ${entry}`);
		return id;
	}
	let importedConversations = 0;
	let importedEntries = 0;
	let skippedExisting = 0;

	for (const item of ordered) {
		const orig = item.conversation;
		const memoKey = `${prefix}:conv:${orig.id}`;
		const existingMapped = await store.getMemo<{
			readonly conversationId: number;
			readonly entryIds: readonly [number, number][];
		}>(memoKey);

		if (existingMapped) {
			const destConvId = await restoredConversation(existingMapped.conversationId);
			convIdMap.set(orig.id, destConvId);
			for (const [oldEntryId, newEntryId] of existingMapped.entryIds) {
				entryIdMap.set(parseEntryId(oldEntryId), parseEntryId(newEntryId));
			}
			skippedExisting++;
			continue;
		}

		const createdMemoKey = `${prefix}:created:${orig.id}`;
		const existingCreated = await store.getMemo<{ readonly conversationId: number }>(createdMemoKey);
		let destConvId: ConversationId;
		if (existingCreated) {
			destConvId = await restoredConversation(existingCreated.conversationId);
		} else {
			const parent = orig.parentId === undefined ? undefined : convIdMap.get(orig.parentId);
			const fork = orig.forkAtEntryId === undefined ? undefined : mappedEntry(orig.forkAtEntryId);
			const options = {
				...(orig.metadata === undefined ? {} : { metadata: copyMetadata(orig.metadata) }),
				now: orig.createdAt,
				idempotencyKey: `${prefix}:create:${orig.id}`,
			};
			const destConv =
				parent !== undefined && fork !== undefined
					? await store.forkConversation(parent, fork, options)
					: await store.createConversation(options);
			await store.putMemo(createdMemoKey, { conversationId: destConv.id }, { ifAbsent: true });
			destConvId = destConv.id;
			importedConversations++;
		}

		convIdMap.set(orig.id, destConvId);

		const mappedPairs: [number, number][] = [];
		for (const entry of item.entries) {
			const remappedHead =
				entry.head === undefined ? undefined : entry.head === entry.id ? "self" : mappedEntry(entry.head);
			const remappedEdits = entry.edits?.map((edit) => ({ ...edit, target: mappedEntry(edit.target) }));
			const draft: EntryDraft = {
				kind: entry.kind,
				timestamp: entry.timestamp,
				...(entry.data === undefined ? {} : { data: copyJson(entry.data) }),
				...(entry.model === undefined ? {} : { model: entry.model }),
				...(remappedHead === undefined ? {} : { head: remappedHead }),
				...(remappedEdits === undefined ? {} : { edits: remappedEdits }),
			};
			const [created] = await store.appendEntries(destConvId, [draft], {
				idempotencyKey: `${prefix}:entry:${orig.id}:${entry.id}`,
				now: entry.timestamp,
			});
			if (!created) throw new Error(`No result for archive entry ${entry.id}`);
			entryIdMap.set(entry.id, created.id);
			mappedPairs.push([entry.id, created.id]);
			importedEntries++;
		}

		for (const st of item.state) {
			await store.putState(destConvId, st.namespace, copyJson(st.value), {
				idempotencyKey: `${prefix}:state:${orig.id}:${st.namespace}`,
			});
		}

		for (const [key, usage] of Object.entries(item.usage.models)) {
			await store.recordUsage(destConvId, "models", key, usage, {
				idempotencyKey: `${prefix}:usage:${orig.id}:models:${key}`,
			});
		}
		for (const [key, usage] of Object.entries(item.usage.tools)) {
			await store.recordUsage(destConvId, "tools", key, usage, {
				idempotencyKey: `${prefix}:usage:${orig.id}:tools:${key}`,
			});
		}

		await store.putMemo(memoKey, { conversationId: destConvId, entryIds: mappedPairs }, { ifAbsent: true });
	}

	const idMap: Record<string, ConversationId> = {};
	for (const [oldId, newId] of convIdMap) idMap[String(oldId)] = newId;
	return {
		importedConversations,
		importedEntries,
		skippedExisting,
		idMap,
	};
}
