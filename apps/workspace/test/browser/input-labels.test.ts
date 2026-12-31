import { expect, it } from "vitest";
import ar from "../../web/src/languages/ar.js";
import de from "../../web/src/languages/de.js";
import es from "../../web/src/languages/es.js";
import fr from "../../web/src/languages/fr.js";
import ja from "../../web/src/languages/ja.js";
import ko from "../../web/src/languages/ko.js";
import zhHans from "../../web/src/languages/zh-hans.js";
import zhHant from "../../web/src/languages/zh-hant.js";

it.each(Object.entries({ ar, de, es, fr, ja, ko, zhHans, zhHant }))(
	"labels prompt and shortcut review choices in %s",
	(_, labels) => {
		for (const key of [
			"Unused arguments",
			"Include unused arguments",
			"Omit unused arguments",
			"Use physical keys",
			"Duplicate shortcut",
			"Invalid shortcut",
			"Only selected shortcuts will change.",
		] as const) {
			expect(labels[key].trim()).not.toBe("");
			expect(labels[key]).not.toBe(key);
		}
		expect(labels["Include unused arguments"]).not.toBe(labels["Omit unused arguments"]);
	},
);
