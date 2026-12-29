import { Type } from "typebox";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { policyReader, resolveSettings, assertPolicyChange, type PolicyDocument } from "@tome/kit/policy";
import { PolicyFile } from "@tome/kit/policy/node";
import { isAbsolute } from "node:path";
import { PluginPreferences, type PluginSchemas, type SettingsPlugin } from "./plugin-settings.js";
import {
	UpdateSettingsSchema,
	type UserSettings,
	type UpdateSettingsInput,
	type ManagedPolicyInfo,
} from "@tome/shared";
import {
	ShortcutBindingsSchema,
	checkShortcutConflicts,
	readShortcutBindings,
	readShortcutFile,
} from "../managed-policy.js";

const managedWorkspaceSchema = Type.Omit(UpdateSettingsSchema, ["onboardingCompleted", "defaultWorkspaceDir"], {
	additionalProperties: false,
});
export const managedSettings = Object.keys(managedWorkspaceSchema.properties);
export async function initializeSettingPreferences(tx: SqliteExecutor) {
	await tx.exec("CREATE TABLE IF NOT EXISTS tome_app_setting_preferences (name TEXT PRIMARY KEY)");
	if (await tx.get("SELECT 1 FROM tome_app_settings WHERE id=1"))
		await tx.exec(
			"INSERT OR IGNORE INTO tome_app_setting_preferences(name) VALUES('userName'),('askFirst'),('theme'),('conversationView')",
		);
	await tx.run("INSERT INTO tome_app_migrations VALUES(29,'managed-settings',?)", new Date().toISOString());
}
const schemas = { workspace: managedWorkspaceSchema, shortcuts: ShortcutBindingsSchema };
export type WorkspacePolicyDocument = PolicyDocument<typeof schemas & PluginSchemas>;

/** One host-selected file can govern many independent installations without copying policy into their data. */
export class WorkspacePolicy {
	readonly file: PolicyFile<WorkspacePolicyDocument> | undefined;
	readonly installation: PolicyFile<ReturnType<typeof readShortcutFile>> | undefined;
	readonly plugins: PluginPreferences;
	readonly #host: { readonly document: WorkspacePolicyDocument } | undefined;

	constructor(
		file?: string | { readonly document: WorkspacePolicyDocument },
		shortcutsFile?: string,
		plugins: readonly SettingsPlugin[] = [],
	) {
		this.plugins = new PluginPreferences(plugins, () => this.document.scopes);
		if (typeof file === "object") {
			this.#host = file;
			return;
		}
		const parse = policyReader({ ...schemas, ...this.plugins.schemas });
		for (const path of [file, shortcutsFile])
			if (path && !isAbsolute(path))
				throw new Error("Managed policy and installation shortcut paths must be absolute.");
		const parsePolicy = (input: unknown) => {
			const document = parse(input);
			const shortcuts = document.scopes.shortcuts;
			if (shortcuts?.defaults) readShortcutBindings(shortcuts.defaults);
			if (shortcuts?.locks) readShortcutBindings(shortcuts.locks);
			checkShortcutConflicts({ ...this.installation?.read(), ...shortcuts?.defaults, ...shortcuts?.locks });
			return document;
		};
		if (shortcutsFile)
			this.installation = new PolicyFile(shortcutsFile, (input) => {
				const bindings = readShortcutFile(input);
				checkShortcutConflicts(bindings);
				const managed = this.file?.read().scopes.shortcuts;
				if (managed) checkShortcutConflicts({ ...bindings, ...managed.defaults, ...managed.locks });
				return bindings;
			});
		if (file) this.file = new PolicyFile(file, parsePolicy);
	}

	get configured() {
		return !!(this.file || this.#host);
	}
	get document(): WorkspacePolicyDocument {
		if (this.#host) return structuredClone(this.#host.document);
		return this.file?.read() ?? { version: 1, scopes: {} };
	}
	resolve(settings: UserSettings, personal: Partial<UserSettings>) {
		return resolveSettings(managedWorkspaceSchema, this.document.scopes.workspace, { defaults: settings, personal });
	}
	accept<P extends UpdateSettingsInput>(patch: P): Partial<P> {
		const scope = this.document.scopes.workspace;
		assertPolicyChange(scope, patch);
		if (!scope?.locks) return patch;
		const personal = { ...patch };
		for (const key of Object.keys(scope.locks)) Reflect.deleteProperty(personal, key);
		return personal;
	}
	info(settings: UserSettings, personal: Partial<UserSettings>): ManagedPolicyInfo {
		const document = this.document;
		const states = [this.file?.state, this.installation?.state];
		const stale = states.some((state) => state?.status === "stale");
		return {
			configured: this.configured,
			...(document.label && { label: document.label }),
			status: stale ? "stale" : "current",
			...(stale && {
				error: "Managed configuration could not reload. The last accepted settings remain in effect.",
			}),
			workspace: this.resolve(settings, personal).fields,
			shortcuts: {
				installation: this.installation?.read() ?? {},
				defaults: document.scopes.shortcuts?.defaults ?? {},
				locks: document.scopes.shortcuts?.locks ?? {},
			},
		};
	}
	watch(changed: () => void) {
		const files = [this.file, this.installation].filter((file) => file !== undefined);
		const unsubscribe = files.map((file) => file.subscribe(changed));
		const timer = files.length ? setInterval(() => this.reload(), 1000) : undefined;
		timer?.unref();
		return () => {
			if (timer) clearInterval(timer);
			for (const stop of unsubscribe) stop();
		};
	}
	reload() {
		this.file?.reload();
		this.installation?.reload();
	}
}
