import { locales, matchLocale, type TextDirection } from "./languages.ts";
/** Named plain text placeholders are interpolated once. Every plural message requires an 'other' form. */
export type LocalMessage = string | ({ readonly other: string } & Partial<Record<Intl.LDMLPluralRule, string>>);
type Names<S> = S extends string
	? S extends `${string}{${infer Name}}${infer Rest}`
		? Name | Names<Rest>
		: never
	: never;
export type MessageArguments<T extends LocalMessage> = string extends T
	? [values?: Readonly<Record<string, string | number>>]
	: T extends string
		? [Names<T>] extends [never]
			? []
			: [values: Readonly<Record<Names<T>, string | number>>]
		: [values: { readonly count: number } & Readonly<Record<Exclude<Names<T[keyof T]>, "count">, string | number>>];
export type MessageBook = Readonly<Record<string, LocalMessage>>;
export interface TranslationCatalog<M extends MessageBook> {
	readonly language: string;
	readonly messages: M;
	readonly translations?: Readonly<Record<string, Partial<Record<keyof M, LocalMessage>>>>;
}
export interface Translator<M extends MessageBook> {
	readonly locale: string;
	readonly formatLocale: string;
	readonly direction: TextDirection;
	text<K extends keyof M & string>(key: K, ...args: MessageArguments<M[K]>): string;
}
const placeholder = /\{([a-zA-Z_][a-zA-Z_0-9]*)\}/g;
export function messageSignature(message: LocalMessage) {
	const keys = new Set<string>();
	for (const text of typeof message === "string" ? [message] : Object.values(message)) {
		for (const match of text.matchAll(placeholder)) keys.add(match[0]);
	}
	return `${typeof message}:${[...keys].sort().join(",")}`;
}
function render(
	number: Intl.NumberFormat,
	key: string,
	template: string,
	values?: Readonly<Record<string, string | number>>,
) {
	if (!template.includes("{")) return template;
	return template.replace(placeholder, (_, name: string) => {
		const input = values?.[name];
		if (!values || !Object.hasOwn(values, name) || input === undefined)
			throw new TypeError(`Missing ${name} for ${key}`);
		return typeof input === "number" ? number.format(input) : input;
	});
}

/** Translate literal labels with named values. Missing labels use the original text. */
export function createLabels<K extends string>(locale: string, translations?: Readonly<Partial<Record<K, string>>>) {
	const number = new Intl.NumberFormat(locale);
	const phrases = new Map<string, string>();
	for (const [label, translation] of Object.entries<string | undefined>(translations ?? {})) {
		if (translation === undefined) continue;
		if (messageSignature(label) !== messageSignature(translation)) throw new Error(`Check placeholders for ${label}`);
		phrases.set(label, translation);
	}
	return function label<const L extends K>(key: L, ...args: MessageArguments<L>): string {
		return render(number, key, phrases.get(key) ?? key, args.at(0));
	};
}

/** Build an independent application or extension catalog. Regional translations can override individual messages. */
export function createTranslator<const M extends MessageBook>(
	catalog: TranslationCatalog<M>,
	preferred: string | readonly string[] = catalog.language,
): Translator<M> {
	const fallback = new Intl.Locale(catalog.language).baseName;
	const snapshot = (messages: Partial<Record<string, LocalMessage>>) => {
		if (!messages || typeof messages !== "object" || Array.isArray(messages))
			throw new TypeError("Expected a message book");
		const result = new Map<string, LocalMessage>();
		for (const [key, value] of Object.entries(messages)) {
			if (!key || value === undefined) throw new TypeError("Missing key or message");
			if (typeof value === "string") result.set(key, value);
			else {
				if (!value || Array.isArray(value) || !Object.hasOwn(value, "other") || typeof value.other !== "string")
					throw new TypeError(`Missing plural other form for ${key}`);
				for (const [form, text] of Object.entries(value)) {
					if (!["zero", "one", "two", "few", "many", "other"].includes(form) || typeof text !== "string")
						throw new TypeError(`Invalid plural form for ${key}`);
				}
				result.set(key, { ...value });
			}
		}
		return result;
	};
	const defaults = snapshot(catalog.messages);
	const books = new Map<string, ReturnType<typeof snapshot>>();
	for (const [locale, translations] of Object.entries(catalog.translations ?? {})) {
		const book = snapshot(translations);
		for (const [key, item] of book) {
			const original = defaults.get(key);
			if (original === undefined || item === undefined || messageSignature(item) !== messageSignature(original))
				throw new Error(`Check placeholders and key for ${locale}.${key}`);
		}
		const tag = new Intl.Locale(locale).baseName;
		if (books.has(tag) || tag === fallback) throw new Error(`Duplicate catalog for ${tag}`);
		books.set(tag, book);
	}
	const requested = typeof preferred === "string" ? [preferred] : preferred;
	const match = matchLocale([fallback, ...books.keys()], requested);
	books.set(fallback, defaults);
	const chosen = match.language;
	const selectedLocale = new Intl.Locale(chosen);
	const script = selectedLocale.maximize().script;
	const compatible = locales(selectedLocale).filter(
		(tag) => books.has(tag) && new Intl.Locale(tag).maximize().script === script,
	);
	const chain = [...new Set([...compatible, fallback])].map((locale) => ({
		book: books.get(locale),
		plural: new Intl.PluralRules(locale),
	}));
	const number = new Intl.NumberFormat(match.locale);
	return {
		locale: chosen,
		formatLocale: match.locale,
		direction: match.direction,
		text(key, ...args) {
			const values: Readonly<Record<string, string | number>> = args[0] ?? {};
			for (const { book, plural } of chain) {
				const message = book?.get(key);
				if (message === undefined) continue;
				const value = values.count;
				if (typeof message !== "string" && (typeof value !== "number" || !Number.isFinite(value)))
					throw new TypeError(`Missing count for ${key}`);
				const template =
					typeof message === "string" ? message : (message[plural.select(Number(value))] ?? message.other);
				return render(number, key, template, values);
			}
			throw new Error(`Unknown message ${key}`);
		},
	};
}

export {
	defineMessages,
	MessageRegistry,
	TranslationRegistrationError,
	readMessageReference,
	type MessageReference,
	type MessageDefinition,
	type TranslationContribution,
} from "./message-registry.ts";

export type TranslationFinding = {
	readonly key: string;
	readonly issue: "missing" | "obsolete" | "stale" | "placeholders";
};

function sameMessage(a: LocalMessage | undefined, b: LocalMessage | undefined) {
	if (a === b) return true;
	if (typeof a !== "object" || typeof b !== "object") return false;
	return (
		Object.keys(a).length === Object.keys(b).length &&
		Object.entries(a).every(([key, value]) => Object.hasOwn(b, key) && Reflect.get(b, key) === value)
	);
}

/** Compare a catalog to the current source. Supply a reviewed pair to flag unchanged translations of edited text. */
export function inspectTranslations(
	source: MessageBook,
	translated: MessageBook,
	reviewed?: { readonly source: MessageBook; readonly translated: MessageBook },
): TranslationFinding[] {
	const findings: TranslationFinding[] = [];
	for (const [key, original] of Object.entries(source)) {
		const value = translated[key];
		if (
			!Object.hasOwn(translated, key) ||
			value === undefined ||
			(typeof value === "string" ? !value.trim() : Object.values(value).some((text) => !text.trim()))
		)
			findings.push({ key, issue: "missing" });
		else if (messageSignature(original) !== messageSignature(value)) findings.push({ key, issue: "placeholders" });
		else if (
			reviewed &&
			Object.hasOwn(reviewed.source, key) &&
			Object.hasOwn(reviewed.translated, key) &&
			!sameMessage(original, reviewed.source[key]) &&
			sameMessage(value, reviewed.translated[key])
		)
			findings.push({ key, issue: "stale" });
	}
	for (const key of Object.keys(translated))
		if (!Object.hasOwn(source, key)) findings.push({ key, issue: "obsolete" });
	return findings;
}
