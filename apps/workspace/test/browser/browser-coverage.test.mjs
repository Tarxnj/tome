import { runSettingsCheck, settingsChecks } from "./settings-browser.mjs";
import { checkProjects, projectChecks } from "./projects-browser.mjs";
import { checkNavigation, navigationChecks } from "./navigation-browser.mjs";
import { it } from "vitest";

it("exercises linked machines and subagent navigation", async () => {
	await import("./machines-browser.mjs");
}, 90000);

for (const check of projectChecks) {
	it(`project browser · ${check.name}`, () => checkProjects([check]), 90_000);
}

for (const check of settingsChecks) {
	it(`settings browser · ${check.name}`, () => runSettingsCheck(check), 90_000);
}

it("exercises the desktop workspace with coverage enabled", async () => {
	await import("./chat-browser.mjs");
}, 180_000);

it("exercises the phone workspace with coverage enabled", async () => {
	await import("./phone-browser.mjs");
}, 180_000);

it.each(navigationChecks)(
	"exercises navigation for $area at $width px with delayed and unavailable responses",
	checkNavigation,
	90_000,
);
