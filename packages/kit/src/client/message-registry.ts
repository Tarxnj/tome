import { ListenerSet, notifyObserver } from "../state/observer.ts";
import {
	createTranslator,
	messageSignature,
	type LocalMessage,
	type MessageArguments,
	type MessageBook,
	type TranslationCatalog,
	type Translator,
} from "./messages.ts";

/** Serializable message data. Each recipient chooses its own locale when rendering. */
export interface MessageReference {
	readonly namespace: string;
	readonly key: string;
	readonly values?: Readonly<Record<string, string | number>>;
}
export interface MessageDefinition<M extends MessageBook = MessageBook> {
	readonly namespace: string;
	readonly catalog: TranslationCatalog<M>;
}
export interface TranslationContribution {
	readonly namespace: string;
	readonly language: string;
	readonly messages: MessageBook;
	/** Replacing an existing translated key must be deliberate. */
	readonly override?: boolean;
}

const namespaceName = /^[a-z][a-z0-9]*(?:[./-][a-z0-9]+)*$/;
function checkNamespace(namespace: string) {
	if (typeof namespace !== "string" || !namespaceName.test(namespace))
		throw new TypeError(`Invalid message namespace ${namespace}`);
}

/** Define a catalog and a type-checked constructor for references to its messages. */
export function defineMessages<const M extends MessageBook>(namespace: string, catalog: TranslationCatalog<M>) {
	checkNamespace(namespace);
	createTranslator(catalog);
	return {
		namespace,
		catalog,
		reference<K extends keyof M & string>(key: K, ...args: MessageArguments<M[K]>): MessageReference {
			const values = args[0];
			return readMessageReference({ namespace, key, ...(values ? { values } : {}) });
		},
	};
}

/** Validate untyped message data at a transport or persistence boundary. */
export function readMessageReference(value: unknown): MessageReference {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected a message reference");
	const record: Record<string, unknown> = Object.fromEntries(Object.entries(value));
	if (Object.keys(record).some((key) => !["namespace", "key", "values"].includes(key)))
		throw new TypeError("Unknown message reference field");
	if (typeof record.namespace !== "string" || typeof record.key !== "string" || !record.key.length)
		throw new TypeError("Expected a message namespace and key");
	checkNamespace(record.namespace);
	if (record.values === undefined) return Object.freeze({ namespace: record.namespace, key: record.key });
	if (!record.values || typeof record.values !== "object" || Array.isArray(record.values))
		throw new TypeError("Expected named message values");
	const values = Object.fromEntries(Object.entries(record.values));
	for (const item of Object.values(values)) {
		if (typeof item !== "string" && !(typeof item === "number" && Number.isFinite(item)))
			throw new TypeError("Message values must be text or finite numbers");
	}
	return Object.freeze({ namespace: record.namespace, key: record.key, values: Object.freeze(values) });
}

export class TranslationRegistrationError extends Error {
	readonly namespace: string;
	constructor(namespace: string, message: string, options?: ErrorOptions) {
		super(`Messages ${namespace}: ${message}`, options);
		this.name = "TranslationRegistrationError";
		this.namespace = namespace;
	}
}
type Catalog = TranslationCatalog<MessageBook>;
type Entry = {
	catalog: Catalog;
	contributions: { language: string; messages: MessageBook }[];
	cache: Map<string, Translator<MessageBook>>;
};
function copyBook(book: Partial<Record<string, LocalMessage>>): MessageBook {
	return Object.fromEntries(
		Object.entries(book)
			.filter((entry): entry is [string, LocalMessage] => entry[1] !== undefined)
			.map(([key, value]) => [key, typeof value === "object" ? { ...value } : value]),
	);
}

/** Own namespace registrations for one application. Invalid registrations leave the previous state intact. */
export class MessageRegistry {
	#entries = new Map<string, Entry>();
	#listeners = new ListenerSet();
	#revision = 0;

	snapshot = () => this.#revision;
	subscribe = (notify: () => void) => this.#listeners.subscribe(notify);
	#changed(entry?: Entry) {
		entry?.cache.clear();
		this.#revision++;
		for (const listener of this.#listeners.snapshot()) notifyObserver(listener);
	}

	/** Register one source catalog. A namespace cannot replace another namespace's source messages. */
	register({ namespace, catalog }: MessageDefinition): () => void {
		try {
			checkNamespace(namespace);
			if (this.#entries.has(namespace)) throw new Error("Namespace already registered");
			createTranslator(catalog);
			const translations = Object.fromEntries(
				Object.entries(catalog.translations ?? {}).map(([language, book]) => [
					new Intl.Locale(language).baseName,
					copyBook(book),
				]),
			);
			const entry: Entry = {
				catalog: {
					language: new Intl.Locale(catalog.language).baseName,
					...(catalog.allowBaseLanguage === undefined ? {} : { allowBaseLanguage: catalog.allowBaseLanguage }),
					messages: copyBook(catalog.messages),
					translations,
				},
				contributions: [],
				cache: new Map(),
			};
			this.#entries.set(namespace, entry);
			this.#changed();
			return () => {
				if (this.#entries.get(namespace) !== entry) return;
				this.#entries.delete(namespace);
				this.#changed();
			};
		} catch (cause) {
			throw new TranslationRegistrationError(namespace, cause instanceof Error ? cause.message : "Invalid catalog", {
				cause,
			});
		}
	}

	/** Add translated keys after their source is registered. Dispose to restore the previous translations. */
	addTranslations({ namespace, language, messages, override = false }: TranslationContribution): () => void {
		try {
			const entry = this.#entries.get(namespace);
			if (!entry) throw new Error("Register the source catalog first");
			if (typeof override !== "boolean") throw new TypeError("Expected a boolean override flag");
			const locale = new Intl.Locale(language).baseName;
			if (locale === entry.catalog.language) throw new Error("Cannot override source messages");
			const current = this.#catalog(entry).translations?.[locale] ?? {};
			for (const [key, message] of Object.entries(messages)) {
				const source = entry.catalog.messages[key];
				if (
					!Object.hasOwn(entry.catalog.messages, key) ||
					source === undefined ||
					messageSignature(source) !== messageSignature(message)
				)
					throw new Error(`Check placeholders and key for ${locale}.${key}`);
				if (!override && Object.hasOwn(current, key))
					throw new Error(`Translation already registered for ${locale}.${key}`);
			}
			createTranslator({
				language: entry.catalog.language,
				messages: entry.catalog.messages,
				translations: { [locale]: messages },
			});
			const item = { language: locale, messages: copyBook(messages) };
			entry.contributions.push(item);
			this.#changed(entry);
			return () => {
				const index = entry.contributions.indexOf(item);
				if (index < 0) return;
				entry.contributions.splice(index, 1);
				if (this.#entries.get(namespace) === entry) this.#changed(entry);
			};
		} catch (cause) {
			throw new TranslationRegistrationError(
				namespace,
				cause instanceof Error ? cause.message : "Invalid translation",
				{ cause },
			);
		}
	}

	#catalog(entry: Entry): Catalog {
		const translations = { ...entry.catalog.translations };
		for (const contribution of entry.contributions)
			translations[contribution.language] = { ...translations[contribution.language], ...contribution.messages };
		return { ...entry.catalog, translations };
	}
	translator(namespace: string, preferred: string | readonly string[]): Translator<MessageBook> {
		const entry = this.#entries.get(namespace);
		if (!entry) throw new TranslationRegistrationError(namespace, "Unknown namespace");
		const cacheKey = JSON.stringify(preferred);
		let translator = entry.cache.get(cacheKey);
		if (!translator) {
			translator = createTranslator(this.#catalog(entry), preferred);
			if (entry.cache.size >= 32) {
				for (const oldest of entry.cache.keys()) {
					entry.cache.delete(oldest);
					break;
				}
			}
			entry.cache.set(cacheKey, translator);
		}
		return translator;
	}
	/** Return plain text only. Unknown references fail instead of displaying an unrelated label. */
	render(reference: MessageReference, preferred: string | readonly string[]): string {
		const { namespace, key, values } = readMessageReference(reference);
		return this.translator(namespace, preferred).text(key, values ?? {});
	}
}
