import assert from "node:assert/strict";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

const labels = {
	ar: "لغة الواجهة",
	de: "Oberflächensprache",
	es: "Idioma de la interfaz",
	fr: "Langue de l’interface",
	ja: "表示言語",
	ko: "화면 언어",
	"zh-Hans": "界面语言",
	"zh-Hant": "介面語言",
	en: "Interface language",
};

export async function checkInterfaceLanguages({ page, server }) {
	await page.addInitScript(() =>
		Object.defineProperty(navigator, "languages", { value: ["zh-TW"], configurable: true }),
	);
	const phone = { width: 360, height: 740 };
	const desktop = { width: 1280, height: 880 };
	await page.setViewportSize(phone);
	await visitPage(page, `${server.url}/settings/appearance`);
	const choice = (name) => page.getByRole("combobox", { name, exact: true });
	await choice(labels["zh-Hant"]).waitFor();
	const select = page.locator('select:has(>option[value="zh-Hant"])');
	const html = page.locator("html");
	assert.equal(await select.inputValue(), "system");
	assert.equal(await html.getAttribute("lang"), "zh-TW");
	for (const viewport of [phone, desktop]) {
		await page.setViewportSize(viewport);
		for (const [language, label] of Object.entries(labels)) {
			await select.selectOption(language);
			await choice(label).waitFor({ timeout: 4500 });
			assert.equal(await html.getAttribute("lang"), language);
			assert.equal(await html.getAttribute("dir"), language === "ar" ? "rtl" : "ltr");
			assert.ok(
				await select.evaluate((element) => {
					const row = element.closest("label");
					const rect = element.getBoundingClientRect();
					return row && row.scrollWidth <= row.clientWidth && rect.left >= 0 && rect.right <= window.innerWidth;
				}),
				`${language} at ${viewport.width}px`,
			);
		}
	}
	await select.selectOption("system");
	await choice(labels["zh-Hant"]).waitFor();
	for (const [requested, language, locale, direction] of [
		["zh-Hant-MO", "zh-Hant", "zh-Hant-MO", "ltr"],
		["ar-Latn", "ar", "ar", "rtl"],
		["xx-CA", "en", "en", "ltr"],
		["ar-EG", "ar", "ar-EG", "rtl"],
	]) {
		await page.evaluate((tag) => {
			Object.defineProperty(navigator, "languages", { value: [tag], configurable: true });
			window.dispatchEvent(new Event("languagechange"));
		}, requested);
		await page.locator(`html[lang="${locale}"]`).waitFor();
		await choice(labels[language]).waitFor();
		assert.equal(await html.getAttribute("dir"), direction);
	}
	await select.selectOption("ar");
	const project = await server.db.createProject({ name: "Studio {path}", projectMachine: "" });
	const other = await page.context().newPage();
	try {
		await other.setViewportSize(desktop);
		await visitPage(other, `${server.url}/`);
		const input = other.locator('textarea[aria-autocomplete="list"]');
		await other.getByRole("textbox", { name: "رسالة", exact: true }).waitFor();
		const direction = () => input.evaluate((el) => getComputedStyle(el).direction);
		assert.equal(await direction(), "rtl");
		await other.getByRole("button", { name: "اختيار مشروع", exact: true }).click();
		await other.getByRole("menuitem", { name: project.name, exact: true }).click();
		const title = other.getByRole("heading", { name: `ماذا نبني في ${project.name}؟`, exact: true });
		await title.waitFor();
		assert.equal(await title.locator("bdi").textContent(), project.name);
		await input.fill("Run my task");
		assert.equal(await direction(), "ltr");
		await input.fill("احفظ هذا النص");
		assert.equal(await direction(), "rtl");
		const handle = other.locator("hr.resize-handle:visible").first();
		const size = async () => Number(await handle.getAttribute("aria-valuenow"));
		const width = await size();
		await handle.press("ArrowLeft");
		assert.ok((await size()) > width);
		await handle.press("ArrowRight");
		assert.equal(await size(), width);
		await select.selectOption("es");
		await other.getByRole("textbox", { name: "Mensaje", exact: true }).waitFor();
		assert.equal(await other.locator("html").getAttribute("dir"), "ltr");
		await other.getByRole("heading", { name: `¿Qué creamos en ${project.name}?`, exact: true }).waitFor();
		assert.equal(await direction(), "rtl");
		assert.equal(await input.inputValue(), "احفظ هذا النص");
		await input.fill("");
		assert.equal(await direction(), "ltr");
		await collectPage(other);
	} finally {
		await other.close();
	}
}
