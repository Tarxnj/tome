export function locales(locale: string) {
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
