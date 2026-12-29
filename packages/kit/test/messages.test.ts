import { expect, it } from "vitest";
import { createLabels, createTranslator } from "../src/client/messages.ts";

const base = {
	heading: "Active work",
	greet: "Hello {name}",
	count: { one: "{count} task", other: "{count} tasks" },
} as const;
it("resolves preferred regions, uses partial catalogs and localizes quantities", () => {
	const t = createTranslator(
		{
			language: "en",
			messages: base,
			translations: {
				fr: {
					heading: "En cours",
					greet: "Bonjour {name}",
					count: { one: "{count} tâche", other: "{count} tâches" },
				},
				"fr-CA": { heading: "Travail en cours" },
			},
		},
		["!!!", "fr-ca", "en"],
	);
	expect(t.locale).toBe("fr-CA");
	expect(t.text("heading")).toBe("Travail en cours");
	expect(t.text("greet", { name: "A {name}" })).toBe("Bonjour A {name}");
	expect(t.text("count", { count: 0 })).toBe("0 tâche");
	expect(t.text("count", { count: 1000 })).toBe(`${new Intl.NumberFormat("fr-CA").format(1000)} tâches`);
});
it("falls back to default text, rejects broken placeholders and does not borrow object keys", () => {
	const t = createTranslator({ language: "en", messages: base, translations: { de: { heading: "Aktiv" } } }, [
		"de-DE",
	]);
	expect(t.text("heading")).toBe("Aktiv");
	expect(t.text("count", { count: 1 })).toBe("1 task");
	expect(t.text("greet", { name: "Ada" })).toBe("Hello Ada");
	expect(createTranslator({ language: "en", messages: base }, "ja").text("heading")).toBe("Active work");
	expect(() =>
		createTranslator({ language: "en", messages: base, translations: { fr: { greet: "Bonjour {other}" } } }, "fr"),
	).toThrow(/placeholder/);
	expect(() =>
		createTranslator({ language: "en", messages: base, translations: { fr: { greet: "Bonjour" } } }, "fr"),
	).toThrow(/placeholder/);
});

it("falls back from a regional locale to its script and uses other for missing plural forms", () => {
	const catalog = {
		language: "en",
		messages: base,
		translations: { "sr-Latn": { heading: "Rad u toku", count: { other: "Ukupno {count}" } } },
	};
	expect(createTranslator(catalog).text("heading")).toBe("Active work");
	const translator = createTranslator(catalog, "sr-Latn-RS");
	expect(translator.locale).toBe("sr-Latn");
	expect(translator.text("heading")).toBe("Rad u toku");
	expect(translator.text("count", { count: 1 })).toBe("Ukupno 1");
	expect(translator.text("greet", { name: "Ada" })).toBe("Hello Ada");
});

it("checks dynamic keys and values from untyped callers at runtime", () => {
	for (const messages of [
		null,
		[],
		{ count: { other: "Items", wrong: "unknown form" } },
		{ count: { other: "Items", one: 1 } },
	]) {
		expect(() => Reflect.apply(createTranslator, undefined, [{ language: "en", messages }])).toThrow(TypeError);
	}
	const translator = createTranslator({ language: "en", messages: base }, "en");
	const render = (...args: unknown[]) => Reflect.apply(translator.text, translator, args);
	expect(() => render("count", { count: "1" })).toThrow("Missing count");
	expect(() => render("greet", {})).toThrow("Missing name");
	expect(() => render("constructor")).toThrow("Unknown message");
});

it("renders inline labels, preserves user text verbatim and rejects changed parameters", () => {
	const translated = createLabels("fr", {
		"Move {item} up": "Monter {item}",
		"{total} steps over {name}": "{name} en {total} étapes",
	});
	expect(translated("Move {item} up", { item: "x {item} $&" })).toBe("Monter x {item} $&");
	const count = new Intl.NumberFormat("fr").format(1212);
	expect(translated("{total} steps over {name}", { total: 1212, name: "Exécution" })).toBe(
		`Exécution en ${count} étapes`,
	);
	const base = createLabels<"Move {item} up" | "label">("en", { label: "Title" });
	expect(base("label")).toBe("Title");
	expect(createLabels<"toString">("en")("toString")).toBe("toString");
	expect(base("Move {item} up", { item: "Page" })).toBe("Move Page up");
	expect(() => createLabels("en", { "From {name}": "From {sender}" })).toThrow(/From/);
	// @ts-expect-error Dynamic labels require every named value.
	expect(() => translated("Move {item} up")).toThrow(/Missing item/);
	// @ts-expect-error Extra fields cannot replace the name.
	expect(() => translated("Move {item} up", { name: "ok" })).toThrow(/Missing item/);
	expect(createLabels<"Plain">("en")("Plain")).toBe("Plain");
});

it("retains validated messages if the caller reuses the catalog for an update", () => {
	const en = { heading: "Active work", total: { other: "{count} notes" } };
	const fr = { heading: "Travail" };
	const t = createTranslator({ language: "en", messages: en, translations: { fr } }, "fr");
	fr.heading = "{other}";
	en.total.other = "{other}";
	expect(t.text("heading")).toBe("Travail");
	expect(t.text("total", { count: 3 })).toBe("3 notes");
});

it("treats an undefined optional label in dynamic catalogs as untranslated", () => {
	const translations = { Done: "Fini", Cancel: "Annuler" };
	Reflect.set(translations, "Done", undefined);
	const label = createLabels("fr", translations);
	expect(label("Done")).toBe("Done");
	expect(label("Cancel")).toBe("Annuler");
});
