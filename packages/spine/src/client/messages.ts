/** Named plain text placeholders are interpolated once. Every plural message requires an 'other' form. */
export type LocalMessage = string | ({ readonly other: string } & Partial<Record<Intl.LDMLPluralRule, string>>);
type Names<S> = S extends string
	? S extends `${string}{${infer Name}}${infer Rest}`
		? Name | Names<Rest>
		: never
	: never;
type ParametersFor<T extends LocalMessage> = T extends string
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
	text<K extends keyof M & string>(key: K, ...args: ParametersFor<M[K]>): string;
}
const placeholder = /\{([a-zA-Z_][a-zA-Z_0-9]*)\}/g;
function signature(message: LocalMessage) {
	const keys = new Set<string>();
	for (const text of typeof message === "string" ? [message] : Object.values(message)) {
		for (const match of text.matchAll(placeholder)) if (match[1]) keys.add(match[1]);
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
		if (signature(label) !== signature(translation)) throw new Error(`Check placeholders for ${label}`);
		phrases.set(label, translation);
	}
	return function label<const L extends K>(key: L, ...args: ParametersFor<L>): string {
		return render(number, key, phrases.get(key) ?? key, args.at(0));
	};
}

function locales(locale: string) {
	try {
		const language = new Intl.Locale(locale);
		return [
			...new Set([
				language.baseName,
				language.script ? `${language.language}-${language.script}` : language.language,
				language.language,
			]),
		];
	} catch {
		return [];
	}
}

/** Build an independent application or extension catalog. Regional translations can override individual messages. */
export function createTranslator<const M extends MessageBook>(
	catalog: TranslationCatalog<M>,
	preferred: string | readonly string[] = catalog.language,
): Translator<M> {
	const fallback = new Intl.Locale(catalog.language).baseName;
	const books = new Map<string, Partial<Record<string, LocalMessage>>>();
	for (const [locale, translations] of Object.entries(catalog.translations ?? {})) {
		for (const [key, item] of Object.entries<LocalMessage | undefined>(translations)) {
			const original = catalog.messages[key];
			if (
				!Object.hasOwn(catalog.messages, key) ||
				original === undefined ||
				item === undefined ||
				signature(item) !== signature(original)
			)
				throw new Error(`Check placeholders and key for ${locale}.${key}`);
		}
		books.set(new Intl.Locale(locale).baseName, translations);
	}
	books.set(fallback, catalog.messages);
	const chosen =
		(typeof preferred === "string" ? [preferred] : preferred).flatMap(locales).find((lang) => books.has(lang)) ??
		fallback;
	const chain = [...new Set([...locales(chosen), fallback])].map((locale) => ({
		book: books.get(locale),
		plural: new Intl.PluralRules(locale),
	}));
	const number = new Intl.NumberFormat(chosen);
	return {
		locale: chosen,
		text(key, ...args) {
			const values: Readonly<Record<string, string | number>> = args[0] ?? {};
			for (const { book, plural } of chain) {
				if (!book || !Object.hasOwn(book, key)) continue;
				const message = book[key];
				if (message === undefined) continue;
				const value = values.count;
				if (typeof message !== "string" && typeof value !== "number")
					throw new TypeError(`Missing count for ${key}`);
				const template =
					typeof message === "string" ? message : (message[plural.select(Number(value))] ?? message.other);
				return render(number, key, template, values);
			}
			throw new Error(`Unknown message ${key}`);
		},
	};
}
