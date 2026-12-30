import { copyJson, type JsonValue } from "@tome/kit/json";
import type { Static, TSchema } from "typebox";
import { Compile } from "typebox/compile";
import type { ConversationStore } from "../store/conversation-store.ts";
import type { ForkStatePolicy } from "../conversations/conversation-records.ts";
import { conversationId, validateStorageKey } from "../conversations/record-ids.ts";
import { withPending } from "./pending-writes.ts";
import { checkedPolicy, detachedIdentity, documentKey } from "./document-records.ts";
import {
	documentHandleBrand,
	type DocumentAddress,
	type DocumentBody,
	type DocumentDefinition,
	type DocumentForkPolicy,
	type DocumentHandle,
	type DocumentHistory,
	type DocumentIdentity,
	type DocumentScope,
	type DocumentSnapshot,
	type DocumentStorage,
	type DocumentValue,
	type StoredDocument,
	type TaskDocumentStore,
	type DocumentTerminalScope,
} from "./document-contracts.ts";

/** Declare the schema and lifecycle of a document before opening it. */
export function defineDocument<
	Schema extends TSchema,
	Scope extends DocumentScope["kind"],
	History extends DocumentHistory = "rewindable",
	Keyed extends boolean = false,
>(options: {
	readonly name: string;
	readonly scope: Scope;
	readonly schema: Schema;
	readonly version?: number;
	readonly history?: History;
	readonly keyed?: Keyed;
	readonly forkPolicy?: DocumentForkPolicy<NoInfer<Scope>, NoInfer<History>>;
	readonly initial: () => Static<Schema>;
	readonly migrate?: (value: JsonValue, fromVersion: number) => unknown;
}): DocumentDefinition<Schema, Scope, History, Keyed>;
export function defineDocument(options: {
	readonly name: string;
	readonly scope: DocumentScope["kind"];
	readonly schema: TSchema;
	readonly version?: number;
	readonly history?: DocumentHistory;
	readonly keyed?: boolean;
	readonly forkPolicy?: ForkStatePolicy;
	readonly initial: () => unknown;
	readonly migrate?: (value: JsonValue, fromVersion: number) => unknown;
}): DocumentDefinition {
	const name = options.name.trim();
	if (!name || name === "__proto__" || name === "tome" || name.startsWith("tome."))
		throw new TypeError("Document name is empty or reserved");
	validateStorageKey(name, "Document name");
	const {
		scope,
		version = 1,
		history = "rewindable",
		keyed = false,
		forkPolicy = scope === "conversation" && history === "rewindable" ? "asOf" : "initial",
	} = options;
	if (scope !== "session" && scope !== "conversation" && scope !== "task")
		throw new TypeError("Invalid document scope");
	if (typeof keyed !== "boolean") throw new TypeError("Document keyed flag must be boolean");
	if (
		typeof options.initial !== "function" ||
		(options.migrate !== undefined && typeof options.migrate !== "function")
	)
		throw new TypeError("Invalid document initializer or migration");
	if (!Number.isSafeInteger(version) || version < 1)
		throw new TypeError("Document version must be a positive integer");
	checkedPolicy(history, forkPolicy);
	if (options.scope !== "conversation" && forkPolicy !== "initial")
		throw new TypeError("Only conversation documents can be copied on fork");
	return Object.freeze({
		...options,
		name,
		version,
		history,
		keyed,
		forkPolicy,
	});
}

const compiledSchemas = new WeakMap<TSchema, ReturnType<typeof Compile>>();

export function parseValue<D extends DocumentDefinition>(definition: D, value: unknown): DocumentValue<D> {
	let validator = compiledSchemas.get(definition.schema);
	if (validator === undefined) {
		validator = Compile(definition.schema);
		compiledSchemas.set(definition.schema, validator);
	}
	return validator.Parse(copyJson(value)) as DocumentValue<D>;
}

function toBody(current: DocumentBody, overrides?: Partial<DocumentBody>): DocumentBody {
	return {
		incarnation: overrides?.incarnation ?? current.incarnation,
		version: overrides?.version ?? current.version,
		history: overrides?.history ?? current.history,
		forkPolicy: overrides?.forkPolicy ?? current.forkPolicy,
		retired: overrides?.retired ?? current.retired,
		value: overrides?.value !== undefined ? overrides.value : current.value,
	};
}

function identityFor<D extends DocumentDefinition>(definition: D, address: DocumentAddress<D>): DocumentIdentity {
	let scope: DocumentScope;
	if (definition.scope === "session" && "sessionId" in address && typeof address.sessionId === "string") {
		scope = { kind: "session", sessionId: address.sessionId };
	} else if (
		definition.scope === "conversation" &&
		"conversationId" in address &&
		typeof address.conversationId === "number"
	) {
		scope = { kind: "conversation", conversationId: conversationId(address.conversationId) };
	} else if (definition.scope === "task" && "runId" in address && typeof address.runId === "string") {
		scope = { kind: "task", runId: address.runId };
	} else {
		throw new TypeError(`Document ${definition.name} requires a ${definition.scope} address`);
	}
	if (definition.keyed && !address.key) throw new TypeError("Keyed document requires a key");
	if (!definition.keyed && address.key !== undefined) throw new TypeError("Singleton document does not accept a key");
	const identity = { scope, name: definition.name, key: address.key ?? "" };
	documentKey(identity);
	return identity;
}

function makeHandle<D extends DocumentDefinition>(
	definition: D,
	identity: DocumentIdentity,
	incarnation: number,
): DocumentHandle<D> {
	const handle: DocumentHandle<D> = {
		definition,
		identity: Object.freeze({ ...identity, scope: Object.freeze({ ...identity.scope }) }),
		incarnation,
		[documentHandleBrand]: true,
	};
	return Object.freeze(handle);
}

function assertLive(handle: DocumentHandle, current: StoredDocument | undefined): asserts current is StoredDocument {
	if (!current || current.retired || current.incarnation !== handle.incarnation)
		throw new Error(`Document handle expired: ${handle.identity.name}`);
}

function checkVersion(definition: DocumentDefinition, current: StoredDocument): void {
	if (current.version > definition.version) throw new Error(`Document ${definition.name} has a newer schema version`);
}

function readValue<D extends DocumentDefinition>(definition: D, current: StoredDocument): DocumentValue<D> {
	checkVersion(definition, current);
	if (current.version === definition.version) return parseValue(definition, current.value);
	if (!definition.migrate)
		throw new Error(`Document ${definition.name} requires a migration from version ${current.version}`);
	return parseValue(definition, definition.migrate(copyJson(current.value), current.version));
}

/** Open and update typed documents backed by a conversation store. */
export class Documents {
	readonly #storage: DocumentStorage;
	constructor(store: Pick<ConversationStore, "documents">) {
		if (!store.documents) throw new Error("Conversation store does not support documents");
		this.#storage = store.documents;
	}

	async #initialize<D extends DocumentDefinition>(
		definition: D,
		address: DocumentAddress<D>,
		mode: "create" | "acquire",
		seed?: DocumentValue<D>,
	): Promise<DocumentHandle<D>> {
		const identity = identityFor(definition, address);
		const initial = seed === undefined ? undefined : copyJson(seed);
		return this.#storage.mutate(identity, (current) => {
			if (current && !current.retired) {
				if (mode === "create") throw new Error(`Document already exists: ${definition.name}`);
				readValue(definition, current);
				return { result: makeHandle(definition, identity, current.incarnation) };
			}
			const document: DocumentBody = {
				incarnation: (current?.incarnation ?? 0) + 1,
				version: definition.version,
				history: definition.history,
				forkPolicy: definition.forkPolicy,
				retired: false,
				value: copyJson(parseValue(definition, initial === undefined ? definition.initial() : initial)),
			};
			return { document, result: makeHandle(definition, identity, document.incarnation) };
		});
	}

	async create<D extends DocumentDefinition>(
		definition: D,
		address: DocumentAddress<D>,
		seed?: DocumentValue<D>,
	): Promise<DocumentHandle<D>> {
		return this.#initialize(definition, address, "create", seed);
	}
	async open<D extends DocumentDefinition>(
		definition: D,
		address: DocumentAddress<D>,
	): Promise<DocumentHandle<D> | undefined> {
		const identity = identityFor(definition, address);
		const current = await this.#storage.snapshot(identity);
		if (!current || current.retired) return undefined;
		readValue(definition, current);
		return makeHandle(definition, identity, current.incarnation);
	}
	async acquire<D extends DocumentDefinition>(
		definition: D,
		address: DocumentAddress<D>,
		seed?: DocumentValue<D>,
	): Promise<DocumentHandle<D>> {
		return this.#initialize(definition, address, "acquire", seed);
	}
	async snapshot(handle: DocumentHandle): Promise<DocumentSnapshot<JsonValue>> {
		const current = await this.#storage.snapshot(handle.identity);
		assertLive(handle, current);
		checkVersion(handle.definition, current);
		return {
			value: copyJson(current.value),
			version: current.version,
			sequence: current.sequence,
			incarnation: current.incarnation,
		};
	}
	async read<D extends DocumentDefinition>(handle: DocumentHandle<D>): Promise<DocumentValue<D>> {
		const current = await this.#storage.snapshot(handle.identity);
		assertLive(handle, current);
		return readValue(handle.definition, current);
	}
	async readLive<D extends DocumentDefinition>(
		handle: DocumentHandle<D>,
	): Promise<{ value: DocumentValue<D>; pending: boolean }> {
		const record = await this.#storage.snapshot(handle.identity);
		assertLive(handle, record);
		const view = withPending(this.#storage, record);
		return {
			value: readValue(handle.definition, view),
			pending: view.pending === true,
		};
	}
	async readAt<D extends DocumentDefinition<TSchema, DocumentScope["kind"], "rewindable">>(
		handle: DocumentHandle<D>,
		sequence: number,
	): Promise<StoredDocument | undefined> {
		if (handle.definition.history !== "rewindable") throw new Error("Document does not support historical reads");
		const record = await this.#storage.snapshot(handle.identity, {
			atSequence: sequence,
			expectedIncarnation: handle.incarnation,
		});
		if (!record || record.incarnation !== handle.incarnation || record.retired) return undefined;
		checkVersion(handle.definition, record);
		return record;
	}
	async write<D extends DocumentDefinition>(handle: DocumentHandle<D>, value: DocumentValue<D>): Promise<void> {
		const captured = copyJson(value);
		await this.#change(handle, () => captured);
	}
	async update<D extends DocumentDefinition>(
		handle: DocumentHandle<D>,
		update: (value: DocumentValue<D>) => DocumentValue<D>,
	): Promise<DocumentValue<D>> {
		return this.#change(handle, update);
	}
	#change<D extends DocumentDefinition>(
		handle: DocumentHandle<D>,
		update: (value: DocumentValue<D>) => unknown,
	): Promise<DocumentValue<D>> {
		return this.#storage.mutate(handle.identity, (current) => {
			assertLive(handle, current);
			const value = parseValue(handle.definition, update(readValue(handle.definition, current)));
			return {
				document: toBody(current, { version: handle.definition.version, value: copyJson(value) }),
				result: value,
			};
		});
	}
	async retire(handle: DocumentHandle): Promise<void> {
		await this.#storage.mutate(handle.identity, (current) => {
			assertLive(handle, current);
			checkVersion(handle.definition, current);
			return { document: toBody(current, { retired: true }), result: undefined };
		});
	}
	async copy(source: DocumentIdentity, destination: DocumentIdentity): Promise<void> {
		const target = detachedIdentity(destination);
		documentKey(source);
		documentKey(target);
		const targetName = target.name.trim();
		if (targetName === "tome" || targetName.startsWith("tome."))
			throw new TypeError("Document name is empty or reserved");
		const current = await this.#storage.snapshot(source);
		if (!current || current.retired) throw new Error(`Document does not exist: ${source.name}`);
		await this.#storage.mutate(target, (previous) => {
			if (previous && !previous.retired) throw new Error(`Document already exists: ${target.name}`);
			return {
				document: toBody(current, {
					incarnation: (previous?.incarnation ?? 0) + 1,
					retired: false,
					value: copyJson(current.value),
				}),
				result: undefined,
			};
		});
	}
}

/** Bind the document API to a store without starting an agent runtime. */
export function createDocuments(store: Pick<ConversationStore, "documents">): Documents {
	return new Documents(store);
}

/** Coordinate task document creation and retirement with engine transitions. */
export function documentLifecycle(store: TaskDocumentStore): {
	beforeStart(
		transition: { readonly runId: string; readonly restart?: true },
		scope: DocumentTerminalScope,
	): Promise<void>;
	beforeTerminal(transition: { readonly runId: string }, scope: DocumentTerminalScope): Promise<void>;
} {
	return {
		beforeStart: (transition, scope) => store.prepareTaskDocumentStart(transition.runId, scope, transition),
		beforeTerminal: (transition, scope) => store.prepareTaskDocumentRetirement(transition.runId, scope),
	};
}
