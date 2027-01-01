import { matchLocale, type LocaleOptions } from "./languages.ts";
/** Match language and maximized script. The first supported language is the fallback. */
export function preferredLanguage<const T extends string>(
	supported: readonly [T, ...T[]],
	requested: readonly string[] = navigator.languages,
	options?: LocaleOptions,
): T {
	return matchLocale(supported, requested, options).language;
}
export type ColorScheme = "light" | "dark";
export type ColorPreference = ColorScheme | "system";

export function preferredColorScheme(mode: ColorPreference): ColorScheme {
	if (mode !== "system") return mode;
	return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Apply the initial choice now. The returned cleanup stops device changes after unmount. */
export function watchColorScheme(mode: ColorPreference, apply: (scheme: ColorScheme) => void) {
	if (mode !== "system") {
		apply(mode);
		return () => {};
	}
	const media = window.matchMedia("(prefers-color-scheme: dark)");
	const update = () => apply(media.matches ? "dark" : "light");
	update();
	media.addEventListener("change", update);
	return () => media.removeEventListener("change", update);
}
