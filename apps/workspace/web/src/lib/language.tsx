import { DirectionProvider } from "@base-ui/react/direction-provider";
import { matchLocale, textDirection } from "@tome/kit/web";
import {
	createLabels,
	createTranslator,
	type MessageRegistry,
	type MessageReference,
	type TranslationCatalog,
	type MessageBook,
	type MessageArguments,
} from "@tome/kit/messages";
import {
	Children,
	createContext,
	useContext,
	useEffect,
	useLayoutEffect,
	useSyncExternalStore,
	useState,
	useMemo,
	type ReactNode,
} from "react";
import { languagePreference as preference, readPreference, writePreference } from "./device-preferences";
import books from "../languages/books";
import type { DisplayLanguage, Phrase } from "../languages/labels";
import {
	languagePacks,
	interfaceLanguages,
	isInterfaceLanguage,
	type InterfaceLanguage,
	type Catalog,
} from "../languages/catalogs";

type Choice = "system" | InterfaceLanguage;
interface Language extends DisplayLanguage {
	choice: Choice;
	language: InterfaceLanguage;
	books: Catalog["books"] | undefined;
	select: (value: string) => void;
	failed: boolean;
	failedLanguage: string;
	catalogueText: (text: string) => string;
}

function selection(value: string | null): Choice {
	return value && isInterfaceLanguage(value) ? value : "system";
}
function systemLanguage() {
	return matchLocale(interfaceLanguages, navigator.languages, { allowBaseLanguage: true });
}

const LanguageContext = createContext<Language | null>(null);
export function LanguageProvider({ children }: { children: ReactNode }) {
	const [choice, setChoice] = useState(() => selection(readPreference(preference)));
	const [system, setSystem] = useState(systemLanguage);
	const [catalogs, setCatalogs] = useState<Partial<Record<InterfaceLanguage, Catalog>>>({});
	const [failed, setFailed] = useState<InterfaceLanguage | null>(null);
	const requested = choice === "system" ? system.language : choice;
	const entry = catalogs[requested];
	const phrases = entry?.default;
	const language = requested === "en" || phrases ? requested : "en";
	const locale = language === requested && choice === "system" ? system.locale : language;
	const direction = textDirection(locale);
	useLayoutEffect(() => {
		document.documentElement.lang = locale;
		document.documentElement.dir = direction;
	}, [locale, direction]);

	useEffect(() => {
		const listeners = new AbortController();
		const { signal } = listeners;
		const sync = () => setChoice(selection(readPreference(preference)));
		const change = () => setSystem(systemLanguage());
		window.addEventListener(
			"storage",
			(event) => {
				if (event.key === preference || event.key === null) sync();
			},
			{ signal },
		);
		window.addEventListener("languagechange", change, { signal });
		window.addEventListener(
			"pageshow",
			(event) => {
				if (!event.persisted) return;
				sync();
				change();
			},
			{ signal },
		);
		return listeners.abort.bind(listeners);
	}, []);
	useEffect(() => {
		if (requested === "en" || phrases) return;
		let active = true;
		setFailed(null);
		languagePacks[requested].load().then(
			(catalog: Catalog) => {
				if (!active) return;
				try {
					createLabels<Phrase>(requested, catalog.default);
					const translations: Readonly<Record<string, MessageBook>> = catalog.books;
					for (const [name, messages] of Object.entries(books))
						createTranslator<MessageBook>({
							language: "en",
							messages,
							translations: { [requested]: translations[name] ?? {} },
						});
					setCatalogs((prior) => ({ ...prior, [requested]: catalog }));
				} catch {
					setFailed(requested);
				}
			},
			() => {
				if (active) setFailed(requested);
			},
		);
		return () => {
			active = false;
		};
	}, [requested, phrases]);

	const value = useMemo<Language>(
		() => ({
			choice,
			language,
			books: entry?.books,
			locale,
			direction,
			failed: failed === requested,
			failedLanguage: requested === "en" ? "English" : languagePacks[requested].name,
			catalogueText(text) {
				const names: Readonly<Record<string, string | undefined>> | undefined =
					language === requested ? phrases : undefined;
				return names && Object.hasOwn(names, text) ? (names[text] ?? text) : text;
			},
			select(value) {
				const next = selection(value);
				writePreference(preference, next === "system" ? null : next);
				setChoice(next);
			},
			t: createLabels<Phrase>(locale, language === requested ? phrases : undefined),
		}),
		[choice, language, locale, direction, requested, failed, phrases, entry],
	);
	return (
		<LanguageContext.Provider value={value}>
			<DirectionProvider direction={direction}>{children}</DirectionProvider>
		</LanguageContext.Provider>
	);
}
export function useLanguage() {
	const language = useContext(LanguageContext);
	if (!language) throw new Error("Missing interface language");
	return language;
}
export function useLabels() {
	return useLanguage().t;
}
/** Keep inline elements in the order chosen by the translator, with no HTML in the catalog. */
export function RichLabel<const K extends Extract<Phrase, `${string}{${string}`>>({
	message,
	parts,
}: {
	message: K;
	parts: Readonly<Record<keyof MessageArguments<K>[0], ReactNode>>;
}) {
	const { catalogueText } = useLanguage();
	const slots: Readonly<Record<string, ReactNode>> = parts;
	return Children.toArray(
		catalogueText(message)
			.split(/\{([a-zA-Z_][a-zA-Z_0-9]*)\}/)
			.map((part, index) => (index % 2 ? slots[part] : part)),
	);
}
export function useMessages<const M extends MessageBook>(catalog: TranslationCatalog<M>) {
	const { locale } = useLanguage();
	return useMemo(() => createTranslator(catalog, locale), [catalog, locale]);
}

/** Built-in plugin messages travel with their language pack, separate from extension modules. */
export function usePluginMessages<K extends keyof typeof books>(name: K) {
	const { locale, language, books: translated } = useLanguage();
	const book = translated?.[name];
	return useMemo(
		() =>
			createTranslator<(typeof books)[K]>(
				{ language: "en", messages: books[name], ...(book && { translations: { [language]: book } }) },
				locale,
			),
		[name, locale, language, book],
	);
}

const MessageContext = createContext<MessageRegistry | null>(null);
export function MessageScope({ registry, children }: { registry: MessageRegistry; children: ReactNode }) {
	return <MessageContext.Provider value={registry}>{children}</MessageContext.Provider>;
}
/** Render message data in this device's language. Raw user content never passes through this hook. */
export function useMessage(reference: MessageReference) {
	const registry = useContext(MessageContext);
	const { locale } = useLanguage();
	if (!registry) throw new Error("Missing workspace message catalogs");
	useSyncExternalStore(registry.subscribe, registry.snapshot);
	return registry.render(reference, locale);
}
