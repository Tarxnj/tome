import { createLabels, createTranslator, type TranslationCatalog, type MessageBook } from "@tome/spine/messages";
import { createContext, useContext, useEffect, useLayoutEffect, useState, useMemo, type ReactNode } from "react";
import { readPreference, writePreference } from "./device-preferences";
import type { DisplayLanguage, Phrases, Phrase } from "../languages/labels";

export type Label = Exclude<Phrase, `${string}{${string}`>;
type Choice = "system" | DisplayLanguage["locale"];
interface Language extends DisplayLanguage {
	choice: Choice;
	select: (value: string) => void;
	failed: boolean;
	catalogueText: (text: string) => string;
}

const preference = "tome.language";
function selection(value: string | null): Choice {
	return value === "fr" || value === "en" ? value : "system";
}
function systemLanguage() {
	for (const language of navigator.languages) {
		const base = language.split("-")[0]?.toLowerCase();
		if (base === "fr" || base === "en") return base;
	}
	return "en";
}

const english = createLabels<Phrase>("en");
const LanguageContext = createContext<Language | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
	const [choice, setChoice] = useState(() => selection(readPreference(preference)));
	const [system, setSystem] = useState(systemLanguage);
	const [phrases, setPhrases] = useState<Phrases>();
	const [failed, setFailed] = useState(false);
	const requested = choice === "system" ? system : choice;
	const locale = requested === "fr" && phrases ? "fr" : "en";
	useLayoutEffect(() => {
		document.documentElement.lang = locale;
	}, [locale]);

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
		if (requested !== "fr" || phrases) return;
		let active = true;
		setFailed(false);
		import("../languages/fr").then(
			({ default: labels }) => {
				if (active) setPhrases(labels);
			},
			() => {
				if (active) setFailed(true);
			},
		);
		return () => {
			active = false;
		};
	}, [requested, phrases]);

	const value = useMemo<Language>(
		() => ({
			choice,
			locale,
			failed: requested === "fr" && failed,
			catalogueText(text) {
				const names: Readonly<Record<string, string>> | undefined = locale === "fr" ? phrases : undefined;
				return names && Object.hasOwn(names, text) ? (names[text] ?? text) : text;
			},
			select(value) {
				const next = selection(value);
				writePreference(preference, next === "system" ? null : next);
				setChoice(next);
			},
			t: locale === "fr" ? createLabels<Phrase>("fr", phrases) : english,
		}),
		[choice, locale, requested, failed, phrases],
	);
	return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}
export function useLanguage() {
	const language = useContext(LanguageContext);
	if (!language) throw new Error("Missing interface language");
	return language;
}
export function useLabels() {
	return useLanguage().t;
}

export function useMessages<const M extends MessageBook>(catalog: TranslationCatalog<M>) {
	const { locale } = useLanguage();
	return useMemo(() => createTranslator(catalog, locale), [catalog, locale]);
}
