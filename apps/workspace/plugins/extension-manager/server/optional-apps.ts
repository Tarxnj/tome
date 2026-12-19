import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { OptionalApp } from "@tome/shared";
import { Type } from "typebox";
import { HttpError, parseSchema } from "../../../src/http/http-body.js";
import type { CreateServerOptions } from "../../../src/http/http-server.js";

const choices = {
	git: "Git controls",
	notes: "Notes",
	preview: "Live preview",
	skills: "Skills",
	voice: "Voice",
};
const Change = Type.Object({ name: Type.String(), enabled: Type.Boolean() }, { additionalProperties: false });

export function optionalApps(dataDir: string, options: CreateServerOptions) {
	const fixed = new Set(options.disabledApps);
	for (const app of options.appExtensions ?? []) {
		fixed.add(app.name);
		for (const dependency of app.requires ?? []) fixed.add(dependency);
	}
	const marker = (name: string) => join(dataDir, `disabled-app-${name}`);
	const apps: OptionalApp[] = [];
	const disabled = [...(options.disabledApps ?? [])];
	for (const [name, title] of Object.entries(choices)) {
		if (fixed.has(name)) continue;
		const active = !existsSync(marker(name));
		apps.push({ name, title, active, enabled: active });
		if (!active) disabled.push(name);
	}
	return {
		disabled,
		apps,
		async change(input: unknown, apply: (name: string, enabled: boolean, save: () => void) => Promise<void>) {
			const { name, enabled } = parseSchema(Change, input);
			const app = apps.find((item) => item.name === name);
			if (!app) throw new HttpError(400, "This service is managed by the host.");
			if (app.enabled === enabled) return;
			await apply(name, enabled, () => {
				if (enabled) rmSync(marker(name), { force: true });
				else writeFileSync(marker(name), "", { flag: "wx", mode: 0o600 });
				if (enabled) disabled.splice(disabled.indexOf(name), 1);
				else disabled.push(name);
				app.active = app.enabled = enabled;
			});
		},
	};
}
