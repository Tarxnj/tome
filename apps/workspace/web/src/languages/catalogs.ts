import type { LocalMessage } from "@tome/kit/messages";
import type books from "./books";
import type { Phrases } from "./labels";

export type Catalog = {
	default: Phrases;
	books: { readonly [K in keyof typeof books]: Readonly<Record<keyof (typeof books)[K], LocalMessage>> };
};

interface LanguagePack {
	name: string;
	load: () => Promise<Catalog>;
}
export const languagePacks = {
	ar: { name: "العربية", load: () => import("./ar") },
	de: { name: "Deutsch", load: () => import("./de") },
	es: { name: "Español", load: () => import("./es") },
	fr: { name: "Français", load: () => import("./fr") },
	ja: { name: "日本語", load: () => import("./ja") },
	ko: { name: "한국어", load: () => import("./ko") },
	"zh-Hans": { name: "简体中文", load: () => import("./zh-hans") },
	"zh-Hant": { name: "繁體中文", load: () => import("./zh-hant") },
} satisfies Record<string, LanguagePack>;
export type InterfaceLanguage = "en" | keyof typeof languagePacks;
export const interfaceLanguages: readonly [InterfaceLanguage, ...InterfaceLanguage[]] = [
	"en",
	...Object.keys(languagePacks).filter(isInterfaceLanguage),
];
export function isInterfaceLanguage(value: string): value is InterfaceLanguage {
	return value === "en" || Object.hasOwn(languagePacks, value);
}
