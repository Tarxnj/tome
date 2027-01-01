export type TextDirection = "ltr" | "rtl";

const rightToLeft = new Set(["Adlm", "Arab", "Hebr", "Mand", "Mend", "Nkoo", "Rohg", "Samr", "Syrc", "Thaa", "Yezi"]);

/** Derive reading direction from the maximized script, including explicit script overrides. */
export function textDirection(locale: string): TextDirection {
	try {
		return rightToLeft.has(new Intl.Locale(locale).maximize().script ?? "") ? "rtl" : "ltr";
	} catch {
		return "ltr";
	}
}

/** Preserve regional parents of variant tags before trying the likely script and base language. */
export function locales(language: Intl.Locale): string[] {
	if (!language.language || language.language === "und") return [language.baseName];
	const script = language.maximize().script;
	const candidates = new Set([language.baseName]);
	let tag = language.baseName;
	const base = [language.language, language.script, language.region].filter(Boolean).join("-");
	while (tag.length > base.length) {
		tag = tag.slice(0, tag.lastIndexOf("-"));
		candidates.add(tag);
	}
	if (language.region) {
		if (script) candidates.add(`${language.language}-${script}-${language.region}`);
		candidates.add(`${language.language}-${language.region}`);
	}
	if (script) candidates.add(`${language.language}-${script}`);
	candidates.add(language.language);
	return [...candidates];
}

export interface LocaleMatch<T extends string = string> {
	/** The supported catalog selected for messages. */
	readonly language: T;
	/** A compatible device locale for dates and numbers. */
	readonly locale: string;
	readonly direction: TextDirection;
}

export interface LocaleOptions {
	/** When no script matches, try an unqualified language catalog before the next preference. */
	readonly allowBaseLanguage?: boolean;
}

/** Match language and maximized script. The first supported catalog is the explicit fallback. */
export function matchLocale<const T extends string>(
	supported: readonly [T, ...T[]],
	requested: readonly string[],
	options?: LocaleOptions,
): LocaleMatch<T> {
	const available = supported.map((language) => ({ language, tag: new Intl.Locale(language) }));
	for (const raw of requested) {
		let tag: Intl.Locale;
		try {
			tag = new Intl.Locale(raw);
		} catch {
			continue;
		}
		if (!tag.language || tag.language === "und") continue;
		const maximized = tag.maximize();
		const compatible = available.filter(({ tag: candidate }) => {
			const full = candidate.maximize();
			return full.language === maximized.language && full.script === maximized.script;
		});
		for (const candidate of locales(tag)) {
			const found = compatible.find(({ tag }) => tag.baseName === candidate);
			if (found) return { language: found.language, locale: tag.toString(), direction: textDirection(raw) };
		}
		const found = compatible[0];
		if (found) return { language: found.language, locale: tag.toString(), direction: textDirection(raw) };
		if (options?.allowBaseLanguage) {
			const base = available.find((item) => item.tag.baseName === tag.language);
			if (base)
				return { language: base.language, locale: base.tag.baseName, direction: textDirection(base.language) };
		}
	}
	return {
		language: supported[0],
		locale: new Intl.Locale(supported[0]).baseName,
		direction: textDirection(supported[0]),
	};
}
