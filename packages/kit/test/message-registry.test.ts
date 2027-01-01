import { expect, it } from "vitest";
import {
	defineMessages,
	formatMessage,
	inspectTranslations,
	MessageRegistry,
	readMessageReference,
	TranslationRegistrationError,
} from "../src/client/messages.ts";

const notices = defineMessages("inbox.notices", {
	language: "en",
	messages: {
		heading: "Inbox",
		greet: "Hello {name}",
		unread: { one: "{count} unread message", other: "{count} unread messages" },
	},
	translations: { fr: { heading: "Réception" } },
});

it("uses local formatters while the sender transmits only a key and validated values", () => {
	const files = defineMessages("files", {
		language: "en",
		messages: {
			result: formatMessage({ other: "{count} results for {term}" }, ({ count, term }, { number }) =>
				count ? `${term} (${number.format(count)})` : `No matches for ${term}`,
			),
		},
	});
	const registry = new MessageRegistry();
	registry.register(files);
	const data = files.reference("result", { count: 0, term: "a {term}" });
	expect(JSON.parse(JSON.stringify(data))).toEqual({
		namespace: "files",
		key: "result",
		values: { count: 0, term: "a {term}" },
	});
	expect(registry.render(data, "en")).toBe("No matches for a {term}");
	const remove = registry.addTranslations({
		namespace: "files",
		language: "fr",
		messages: {
			result: formatMessage(
				{ other: "{count} pour {term}" },
				({ count, term }, { locale, plural }) =>
					`${locale} · ${term} · ${plural.select(count) === "one" ? "unique" : "plusieurs"}`,
			),
		},
	});
	expect(registry.render(data, "fr-CA")).toBe("fr-CA · a {term} · unique");
	expect(() => registry.render({ ...data, values: { count: 5 } }, "fr")).toThrow("Missing term");
	expect(() => registry.render({ ...data, values: { count: "3", term: "x" } }, "fr")).toThrow("Missing count");
	remove();
	expect(registry.render(files.reference("result", { count: 12345, term: "items" }), "en-US")).toBe("items (12,345)");
});

it("uses the source locale policy when registering a catalog", () => {
	const registry = new MessageRegistry();
	const title = defineMessages("script", {
		language: "en",
		allowBaseLanguage: true,
		messages: { heading: "Welcome" },
		translations: { zh: { heading: "欢迎" } },
	});
	registry.register(title);
	expect(registry.render(title.reference("heading"), "zh-Hant-MO")).toBe("欢迎");
});

it("renders serializable references independently for each recipient", () => {
	const registry = new MessageRegistry();
	registry.register(notices);
	registry.addTranslations({ namespace: notices.namespace, language: "fr", messages: { greet: "Bonjour {name}" } });
	const payload = JSON.parse(JSON.stringify(notices.reference("greet", { name: "Ada {name} <b>" })));
	const received = readMessageReference(payload);
	expect(registry.render(received, "fr-CA")).toBe("Bonjour Ada {name} <b>");
	expect(registry.render(received, "en-GB")).toBe("Hello Ada {name} <b>");
	expect(registry.render(notices.reference("unread", { count: 2 }), "fr")).toBe("2 unread messages");
	// @ts-expect-error The reference constructor requires the source message's named values.
	expect(() => registry.render(notices.reference("greet", { other: "Ada" }), "en")).toThrow(TypeError);
});

it("keeps namespaces independent and requires explicit translation overrides", () => {
	const registry = new MessageRegistry();
	registry.register(notices);
	registry.register(defineMessages("calendar", { language: "en", messages: { heading: "Calendar" } }));
	expect(registry.render({ namespace: "calendar", key: "heading" }, "fr")).toBe("Calendar");
	const revision = registry.snapshot();
	expect(() => registry.register(notices)).toThrow(TranslationRegistrationError);
	expect(() =>
		registry.addTranslations({ namespace: notices.namespace, language: "fr", messages: { heading: "Autre" } }),
	).toThrow(TranslationRegistrationError);
	expect(registry.snapshot()).toBe(revision);
	const remove = registry.addTranslations({
		namespace: notices.namespace,
		language: "fr",
		messages: { heading: "Autre" },
		override: true,
	});
	expect(registry.render(notices.reference("heading"), "fr")).toBe("Autre");
	remove();
	remove();
	expect(registry.render(notices.reference("heading"), "fr")).toBe("Réception");
});

it("rejects invalid contributions atomically and reports their namespace", () => {
	const registry = new MessageRegistry();
	registry.register(notices);
	for (const messages of [{ greet: "Bonjour {other}" }, { absent: "Absent" }, { unread: { one: "{count}" } }]) {
		expect(() =>
			Reflect.apply(registry.addTranslations, registry, [
				{ namespace: notices.namespace, language: "fr", messages },
			]),
		).toThrow(TranslationRegistrationError);
	}
	expect(() =>
		registry.addTranslations({ namespace: notices.namespace, language: "en", messages: { heading: "Changed" } }),
	).toThrow(/source messages/);
	expect(registry.render(notices.reference("greet", { name: "Ada" }), "fr")).toBe("Hello Ada");
	try {
		registry.addTranslations({ namespace: "unregistered", language: "fr", messages: {} });
		throw new Error("Expected a registration error");
	} catch (error) {
		expect(error).toBeInstanceOf(TranslationRegistrationError);
		if (error instanceof TranslationRegistrationError) expect(error.namespace).toBe("unregistered");
	}
});

it("snapshots caller data, restores stacked overrides, and retires old registration handles", () => {
	const registry = new MessageRegistry();
	let changes = 0;
	const stop = registry.subscribe(() => changes++);
	const removeSource = registry.register(notices);
	const data = { greet: "Bonjour {name}" };
	const first = registry.addTranslations({ namespace: notices.namespace, language: "fr", messages: data });
	data.greet = "Broken {other}";
	const second = registry.addTranslations({
		namespace: notices.namespace,
		language: "fr",
		messages: { greet: "Salut {name}" },
		override: true,
	});
	first();
	expect(registry.render(notices.reference("greet", { name: "Ada" }), "fr")).toBe("Salut Ada");
	second();
	expect(registry.render(notices.reference("greet", { name: "Ada" }), "fr")).toBe("Hello Ada");
	removeSource();
	expect(() => registry.render(notices.reference("heading"), "en")).toThrow(TranslationRegistrationError);
	registry.register(notices);
	removeSource();
	expect(registry.render(notices.reference("heading"), "en")).toBe("Inbox");
	expect(changes).toBe(7);
	stop();
	registry.addTranslations({ namespace: notices.namespace, language: "de", messages: { heading: "Posteingang" } });
	expect(changes).toBe(7);
});

it("checks message data at the boundary without using inherited fields", () => {
	for (const value of [
		null,
		[],
		{ namespace: "inbox.notices", key: "greet", html: true },
		{ namespace: "!", key: "x" },
		Object.create({ namespace: "inbox.notices", key: "greet" }),
		{ namespace: "inbox.notices", key: "x", values: { count: NaN } },
		{ namespace: "inbox.notices", key: "x", values: ["not named"] },
		{ namespace: "inbox.notices", key: "x", values: { count: {} } },
	])
		expect(() => readMessageReference(value)).toThrow(TypeError);
	const reference = readMessageReference(
		JSON.parse('{"namespace":"inbox.notices","key":"greet","values":{"__proto__":"plain","name":"Ada"}}'),
	);
	expect(reference.values?.__proto__).toBe("plain");
	expect(Object.isFrozen(reference.values)).toBe(true);
});

it("keeps the previous catalog usable after a broken listener or duplicate normalized locale", () => {
	const registry = new MessageRegistry();
	let seen = 0;
	registry.subscribe(() => {
		throw new Error("UI closed");
	});
	registry.subscribe(() => seen++);
	const stop = registry.register(notices);
	expect(seen).toBe(1);
	expect(() =>
		registry.register({
			namespace: "other",
			catalog: { language: "fr", messages: { ok: "Oui" }, translations: { EN: { ok: "Yes" }, en: { ok: "Yes" } } },
		}),
	).toThrow(/Duplicate catalog/);
	expect(() =>
		registry.register({
			namespace: "other",
			catalog: { language: "fr", messages: { ok: "Oui" }, translations: { FR: { ok: "Non" } } },
		}),
	).toThrow(/Duplicate catalog/);
	const undo = registry.addTranslations({
		namespace: notices.namespace,
		language: "zh-Hant",
		messages: { heading: "收件匣" },
	});
	registry.addTranslations({ namespace: notices.namespace, language: "zh", messages: { greet: "你好 {name}" } });
	expect(registry.render(notices.reference("heading"), "zh-TW")).toBe("收件匣");
	expect(registry.render(notices.reference("greet", { name: "A" }), "zh-TW")).toBe("Hello A");
	undo();
	stop();
	expect(seen).toBe(5);
});

it("distinguishes missing text, stale translations, changed parameters and obsolete labels", () => {
	const source = {
		heading: "Welcome",
		missing: "New",
		empty: "X",
		moved: "Move {thing}",
		edited: "Updated",
		tasks: { one: "{count} task", other: "{count} tasks" },
	};
	const translated = {
		heading: "Bienvenue",
		empty: " ",
		moved: "Acheminer {item}",
		edited: "Modifié",
		old: "Ancien",
		tasks: { one: "{count} tâche", other: "{count} tâches" },
	};
	const findings = inspectTranslations(source, translated, {
		source: { ...source, heading: "Hello", edited: "Edit", tasks: { other: "{count} tasks", one: "{count} task" } },
		translated: { ...translated, edited: "Modifier" },
	});
	expect(findings).toEqual([
		{ key: "heading", issue: "stale" },
		{ key: "missing", issue: "missing" },
		{ key: "empty", issue: "missing" },
		{ key: "moved", issue: "placeholders" },
		{ key: "old", issue: "obsolete" },
	]);
});

it("rejects a non-boolean override and reports blank plural forms as untranslated", () => {
	const registry = new MessageRegistry();
	registry.register(notices);
	expect(() =>
		Reflect.apply(registry.addTranslations, registry, [
			{
				namespace: notices.namespace,
				language: "fr",
				messages: { heading: "Other" },
				override: "false",
			},
		]),
	).toThrow(TranslationRegistrationError);
	expect(registry.render(notices.reference("heading"), "fr")).toBe("Réception");
	expect(
		inspectTranslations(
			{ files: { one: "One file", other: "{count} files" } },
			{ files: { one: " ", other: "{count} fichiers" } },
		),
	).toEqual([{ key: "files", issue: "missing" }]);
});

it("discards old language choices and a delayed removal after the source has been reinstalled", () => {
	const registry = new MessageRegistry();
	const remove = registry.register(notices);
	const old = registry.addTranslations({
		namespace: notices.namespace,
		language: "de",
		messages: { heading: "Posteingang" },
	});
	const de = registry.translator(notices.namespace, "de");
	for (let i = 0; i < 40; i++) {
		const choice = registry.translator(notices.namespace, `fr-CA-x-${i}`);
		expect(choice.text("heading")).toBe("Réception");
	}
	const next = registry.translator(notices.namespace, "de");
	expect(next).not.toBe(de);
	expect(next.text("heading")).toBe("Posteingang");
	remove();
	registry.register(notices);
	const revision = registry.snapshot();
	old();
	expect(registry.snapshot()).toBe(revision);
	expect(registry.render(notices.reference("heading"), "de")).toBe("Inbox");
});

it("rejects an empty key and preserves the namespace for retry", () => {
	const registry = new MessageRegistry();
	expect(() =>
		registry.register(defineMessages(notices.namespace, { language: "en", messages: { "": "Missing" } })),
	).toThrow(/Missing key/);
	registry.register(notices);
	expect(registry.render(notices.reference("heading"), "en")).toBe("Inbox");
});

it("reports a plugin catalog failure before it can replace published text", () => {
	const registry = new MessageRegistry();
	const messages = {
		get heading(): string {
			throw "Failed to load locale";
		},
	};
	const { namespace } = notices;
	expect(() => registry.register({ namespace, catalog: { language: "en", messages } })).toThrow(/Invalid catalog/);
	registry.register(notices);
	expect(() => registry.addTranslations({ namespace, language: "de", messages })).toThrow(/Invalid translation/);
	expect(registry.render(notices.reference("heading"), "de")).toBe("Inbox");
});
