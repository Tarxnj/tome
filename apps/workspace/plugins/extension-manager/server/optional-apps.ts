import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AppContext, AppExtensions } from "../../../src/extensions/app-registry.js";
import { builtinApps } from "../../../src/extensions/builtin-apps.js";
import type { Builtin, OptionalApp } from "@tome/shared";
import { Type } from "typebox";
import { HttpError, parseSchema } from "@tome/kit/http";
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
	const fixedGroups = new Set(options.disabledExtensions);
	const required = new Set<string>();
	for (const app of options.appExtensions ?? []) {
		if (disabled.includes(app.name)) {
			for (const group of app.toolGroups ?? []) fixedGroups.add(group);
			continue;
		}
		fixed.add(app.name);
		for (const dependency of app.requires ?? []) {
			if (
				optIn.has(dependency) &&
				!options.appExtensions?.some((item) => item.name === dependency) &&
				!existsSync(join(dataDir, `enabled-app-${dependency}`))
			)
				throw new Error(`Enable the optional plugin before requiring it: ${dependency}`);
			required.add(dependency);
		}
	}
	const marker = (name: string) => join(dataDir, `${optIn.has(name) ? "enabled" : "disabled"}-app-${name}`);
	const available: OptionalApp[] = [];
	const forced = new Set<string>();
	for (const [name, title] of Object.entries(choices)) {
		if (fixed.has(name)) continue;
		const saved = existsSync(marker(name)) === optIn.has(name);
		const active = saved || required.has(name);
		if (active && !saved) forced.add(name);
		available.push({ name, title, active, enabled: active });
		if (!active) disabled.push(name);
	}
	const apps = available.filter(({ name }) => !required.has(name));
	return {
		disabled,
		fixedGroups,
		apps,
		refresh(plugins: AppExtensions["plugins"]) {
			const visible = available.filter(({ name }) => !plugins.some((plugin) => plugin.requires?.includes(name)));
			apps.splice(0, apps.length, ...visible);
		},
		async change(input: unknown, apply: (name: string, enabled: boolean, save: () => void) => Promise<void>) {
			const { name, enabled } = parseSchema(Change, input);
			const app = apps.find((item) => item.name === name);
			if (!app) throw new HttpError(400, "This service is managed by the host.");
			if (app.enabled === enabled) return;
			await apply(name, enabled, () => {
				if (enabled !== optIn.has(name)) rmSync(marker(name), { force: true });
				else if (!forced.has(name) || !existsSync(marker(name)))
					writeFileSync(marker(name), "", { flag: "wx", mode: 0o600 });
				forced.delete(name);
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
) {
	apps.subscribe(() => optional.refresh(apps.plugins));
	return (input: unknown, check: () => void = () => {}) =>
		optional.change(input, async (name, enabled, save) => {
			check();
			const feature = builtinApps.find((app) => app.name === name);
			if (!feature) throw new HttpError(400, "Unknown application service.");
			const uses = (key: string) => (key === name ? enabled : apps.usesBuiltin(key));
			const groups = feature.toolGroups ?? [];
			const tools = name === "git" || name === "preview" || groups.length > 0;
			const busy = new HttpError(409, "Wait until agents and their workers are idle, then try again.");
			if (tools) {
				const { busy: running, waiting } = await context.runtime.getBusySets();
				if (running.size || waiting.size) throw busy;
			}
			await apps.switchBuiltin(feature, enabled, () => {
				check();
				if (!tools) return save();
				const active = (group: Builtin) =>
					groups.includes(group) ? enabled && !optional.fixedGroups.has(group) : !hiddenTools.has(group);
				if (
					!context.runtime.updateTools(
						uses("git") && uses("projects"),
						uses("computer") && uses("preview") ? context.previews?.open : undefined,
						active("skills"),
						save,
						active("documents"),
					)
				)
					throw busy;
				for (const group of groups) {
					if (active(group)) hiddenTools.delete(group);
					else hiddenTools.add(group);
				}
			});
			context.events.emit({ type: "tools.updated" });
		});
}
