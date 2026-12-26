import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AppContext, AppExtensions } from "../../../src/extensions/app-registry.js";
import { builtinApps } from "../../../src/extensions/builtin-apps.js";
import type { Builtin, OptionalApp } from "@tome/shared";
import { Type } from "typebox";
import { HttpError, parseSchema } from "@tome/spine/http";
import type { CreateServerOptions } from "../../../src/http/http-server.js";

const optIn = new Set(["saved-reports", "discord"]);
const choices = {
	"saved-reports": "Reports",
	discord: "Discord",
	git: "Git controls",
	notes: "Notes",
	preview: "Live preview",
	skills: "Skills",
	voice: "Voice",
};
const Change = Type.Object({ name: Type.String(), enabled: Type.Boolean() }, { additionalProperties: false });

export function optionalApps(dataDir: string, options: CreateServerOptions) {
	const disabled = [...(options.disabledApps ?? [])];
	const fixed = new Set(disabled);
	for (const app of options.appExtensions ?? []) {
		if (disabled.includes(app.name)) continue;
		fixed.add(app.name);
		for (const dependency of app.requires ?? []) {
			if (
				optIn.has(dependency) &&
				!options.appExtensions?.some((item) => item.name === dependency) &&
				!existsSync(join(dataDir, `enabled-app-${dependency}`))
			)
				throw new Error(`Enable the optional plugin before requiring it: ${dependency}`);
			fixed.add(dependency);
		}
	}
	const marker = (name: string) => join(dataDir, `${optIn.has(name) ? "enabled" : "disabled"}-app-${name}`);
	const apps: OptionalApp[] = [];
	for (const [name, title] of Object.entries(choices)) {
		if (fixed.has(name)) continue;
		const active = existsSync(marker(name)) === optIn.has(name);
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
				if (enabled !== optIn.has(name)) rmSync(marker(name), { force: true });
				else writeFileSync(marker(name), "", { flag: "wx", mode: 0o600 });
				if (enabled) disabled.splice(disabled.indexOf(name), 1);
				else disabled.push(name);
				app.active = app.enabled = enabled;
			});
		},
	};
}

export function featureControl(
	context: AppContext,
	apps: AppExtensions,
	optional: ReturnType<typeof optionalApps>,
	hiddenTools: Set<Builtin>,
	skillsDisabled: boolean | undefined,
) {
	return (input: unknown, check: () => void = () => {}) =>
		optional.change(input, async (name, enabled, save) => {
			check();
			const feature = builtinApps.find((app) => app.name === name);
			if (!feature) throw new HttpError(400, "Unknown application service.");
			const uses = (key: string) => (key === name ? enabled : apps.usesBuiltin(key));
			const tools = name === "git" || name === "preview" || name === "skills";
			const busy = new HttpError(409, "Wait until agents and their workers are idle, then try again.");
			if (tools) {
				const { busy: running, waiting } = await context.runtime.getBusySets();
				if (running.size || waiting.size) throw busy;
			}
			await apps.switchBuiltin(feature, enabled, () => {
				check();
				if (!tools) return save();
				const skills = uses("skills") && !skillsDisabled;
				if (
					!context.runtime.updateTools(
						uses("git") && uses("projects"),
						uses("computer") && uses("preview") ? context.previews?.open : undefined,
						skills,
						save,
					)
				)
					throw busy;
				if (skills) hiddenTools.delete("skills");
				else hiddenTools.add("skills");
			});
			context.events.emit({ type: "tools.updated" });
		});
}
