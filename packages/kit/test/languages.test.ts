import { expect, it } from "vitest";
import { matchLocale, preferredLanguage, textDirection } from "../src/client/web.ts";
import { createTranslator } from "../src/client/messages.ts";

it("can choose a language-only catalog across scripts without inheriting the wrong direction or format", () => {
	const base = { allowBaseLanguage: true };
	expect(matchLocale(["en", "ar", "fr"], ["ar-Latn", "fr-FR"], base)).toEqual({
		language: "ar",
		locale: "ar",
		direction: "rtl",
	});
	expect(matchLocale(["en", "zh"], ["zh-Hant-MO"], base)).toEqual({ language: "zh", locale: "zh", direction: "ltr" });
	expect(preferredLanguage(["en", "az-Latn"], ["az-Arab"], base)).toBe("en");
	expect(matchLocale(["en", "zh", "zh-Hant"], ["zh-Hant-MO"], base).language).toBe("zh-Hant");
	const t = createTranslator(
		{ language: "en", messages: { yes: "Yes" }, translations: { ar: { yes: "نعم" } }, ...base },
		"ar-Latn",
	);
	expect(t.text("yes")).toBe("نعم");
	expect(t).toMatchObject({ direction: "rtl", formatLocale: "ar" });
});

it("matches maximized scripts before falling back to a base language", () => {
	const supported = ["en", "zh-Hans", "zh-Hant", "sr-Latn", "sr-Cyrl"] as const;
	expect(preferredLanguage(supported, ["zh-TW"])).toBe("zh-Hant");
	expect(preferredLanguage(supported, ["zh-HK"])).toBe("zh-Hant");
	expect(preferredLanguage(supported, ["zh-CN"])).toBe("zh-Hans");
	expect(preferredLanguage(supported, ["zh-SG"])).toBe("zh-Hans");
	expect(preferredLanguage(supported, ["sr-RS"])).toBe("sr-Cyrl");
	expect(preferredLanguage(supported, ["sr-Latn-RS"])).toBe("sr-Latn");
	expect(preferredLanguage(["en", "zh-Hans"], ["zh-Hant", "en"])).toBe("en");
	expect(preferredLanguage(["en", "fr"], ["bad_tag", "it", "fr-CA"])).toBe("fr");
});

it("preserves a compatible device region and Unicode formatting extensions", () => {
	expect(matchLocale(["en", "fr"], ["fr-CA-u-nu-latn"])).toEqual({
		language: "fr",
		locale: "fr-CA-u-nu-latn",
		direction: "ltr",
	});
	expect(matchLocale(["en", "ar"], ["ar-EG"])).toEqual({ language: "ar", locale: "ar-EG", direction: "rtl" });
	expect(matchLocale(["en", "zh-Hant"], ["zh-TW"])).toEqual({
		language: "zh-Hant",
		locale: "zh-TW",
		direction: "ltr",
	});
	expect(matchLocale(["en", "fr"], ["it"])).toEqual({ language: "en", locale: "en", direction: "ltr" });
	const t = createTranslator(
		{ language: "en", messages: { total: "Total {count}" }, translations: { fr: { total: "Total {count}" } } },
		"fr-CA",
	);
	expect(t.locale).toBe("fr");
	expect(t.formatLocale).toBe("fr-CA");
	expect(t.text("total", { count: 1234.5 })).toBe(`Total ${new Intl.NumberFormat("fr-CA").format(1234.5)}`);
});

it("derives direction from script including explicit Latin overrides", () => {
	for (const tag of ["ar", "he-IL", "fa", "ur-PK", "ps", "dv"]) expect(textDirection(tag)).toBe("rtl");
	for (const tag of ["en", "ja", "ar-Latn", "az-Latn", "bad_tag"]) expect(textDirection(tag)).toBe("ltr");
});

it("retains a region when dropping a locale variant and skips unknown language tags", () => {
	expect(matchLocale(["de", "de-CH"], ["de-CH-1996"]).language).toBe("de-CH");
	expect(matchLocale(["de", "de-Latn"], ["de"]).language).toBe("de");
	expect(matchLocale(["de", "de-CH"], ["de-Latn-CH"]).language).toBe("de-CH");
	expect(matchLocale(["zh-Hant", "zh-Hant-TW"], ["zh-TW"]).language).toBe("zh-Hant-TW");
	expect(matchLocale(["en", "fr"], ["und", "fr-CA"]).language).toBe("fr");
	expect(textDirection("ku-Yezi")).toBe("rtl");
	const t = createTranslator(
		{
			language: "en",
			messages: { title: "View", label: "Price" },
			translations: { de: { label: "Preis" }, "de-CH": { label: "Betrag" }, "de-CH-1996": { title: "Ansicht" } },
		},
		"de-CH-1996",
	);
	expect(t.text("title")).toBe("Ansicht");
	expect(t.text("label")).toBe("Betrag");
});

it("preserves a requested region when a second regional variant is the only available catalog", () => {
	expect(matchLocale(["en", "fr-FR"], ["fr-CA"])).toEqual({ language: "fr-FR", locale: "fr-CA", direction: "ltr" });
});

it("falls back to a local catalog when the device language has no known script", () => {
	expect(matchLocale(["en", "qaa"], ["qaa-US"])).toEqual({ language: "qaa", locale: "qaa-US", direction: "ltr" });
	const t = createTranslator({ language: "und", messages: { ready: "Ready" } }, "und");
	expect(t.text("ready")).toBe("Ready");
});

it("skips incompatible scripts even when every message is translated", () => {
	for (const [preferred, language, text] of [
		["zh-Hant-MO", "zh", "活动"],
		["ar-Latn", "ar", "النشاط"],
	] as const) {
		const t = createTranslator(
			{ language: "en", messages: { title: "Activity" }, translations: { [language]: { title: text } } },
			preferred,
		);
		expect(t.text("title")).toBe("Activity");
		expect(t).toMatchObject({ locale: "en", formatLocale: "en", direction: "ltr" });
	}
	expect(matchLocale(["en", "ar", "fr"], ["ar-Latn", "fr-CA"])).toEqual({
		language: "fr",
		locale: "fr-CA",
		direction: "ltr",
	});
	expect(matchLocale(["en", "ar", "ar-Latn"], ["ar-Latn"])).toEqual({
		language: "ar-Latn",
		locale: "ar-Latn",
		direction: "ltr",
	});
	expect(matchLocale(["en", "zh-Hans", "zh-Hant"], ["zh-Hant-MO"])).toEqual({
		language: "zh-Hant",
		locale: "zh-Hant-MO",
		direction: "ltr",
	});
});
