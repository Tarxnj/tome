import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
	policyReader,
	resolveSettings,
	assertPolicyChange,
	PolicyLocked,
	pluginSettingsSchema,
} from "../src/policy/index.ts";
import { definePlugin } from "../src/host/plugins.ts";
import { PolicyFile } from "../src/policy/node.ts";

const schema = Type.Object({
	execute: Type.Boolean(),
	theme: Type.Enum(["light", "dark"]),
	retries: Type.Integer({ minimum: 0 }),
});
const read = policyReader({ app: schema });

describe("managed policy", () => {
	it("validates declared plugin defaults and uses the same field bounds for administrator policy", () => {
		const options = ["compact", "detailed"];
		const choices: readonly string[] = options;
		const plugin = definePlugin({
			name: "reports",
			version: "1.0",
			managedSettings: {
				showDates: { type: "boolean", label: "Show dates", default: true },
				rows: { type: "integer", label: "Rows", minimum: 1, maximum: 50, default: 5 },
				style: { type: "choice", label: "Style", options: choices, default: "compact" },
			},
		});
		const { fields, schema, defaults } = pluginSettingsSchema(plugin.managedSettings);
		options.push("later");
		const parse = policyReader({ reports: schema });
		const document = parse({
			version: 1,
			scopes: { reports: { defaults: { style: "detailed" }, locks: { showDates: false } } },
		});
		expect(fields).not.toEqual(plugin.managedSettings);
		expect(resolveSettings(schema, document.scopes.reports, { defaults }).values).toEqual({
			showDates: false,
			style: "detailed",
			rows: 5,
		});
		for (const locks of [
			{ style: "later" },
			{ rows: -1 },
			{ rows: 1.1 },
			{ rows: 51 },
			{ showDates: 0 },
			{ other: true },
		])
			expect(() => parse({ version: 1, scopes: { reports: { locks } } })).toThrow();
	});

	it("rejects unbounded or inconsistent plugin fields at registration", () => {
		for (const input of [
			{},
			{ enabled: { type: "boolean", label: " ", default: false } },
			{ rows: { type: "integer", label: "Rows", default: 1 } },
			{ rows: { type: "integer", label: "Rows", minimum: 1, maximum: 2, default: 3 } },
			{ format: { type: "choice", label: "Format", options: ["one", "one"], default: "one" } },
			{ format: { type: "choice", label: "Format", options: ["one"], default: "other" } },
			{ constructor: { type: "boolean", label: "Enabled", default: true } },
			{ "bad key": { type: "boolean", label: "Enabled", default: true } },
		])
			expect(() => pluginSettingsSchema(input)).toThrow();
	});
	it("resolves defaults, installation, policy defaults, personal choices and locks with provenance", () => {
		const document = read({
			version: 1,
			label: "Device administrator",
			scopes: { app: { defaults: { theme: "light" }, locks: { execute: false, retries: 0 } } },
		});
		const effective = resolveSettings(schema, document.scopes.app, {
			defaults: { execute: true, theme: "dark", retries: 3 },
			installation: { theme: "dark", retries: 2 },
			personal: { execute: true, retries: 5 },
		});
		expect(effective.values).toEqual({ execute: false, theme: "light", retries: 0 });
		expect(effective.fields).toEqual({
			execute: { source: "policy", locked: true },
			theme: { source: "policy-default", locked: false },
			retries: { source: "policy", locked: true },
		});
		expect(() => assertPolicyChange(document.scopes.app, { execute: true })).toThrow(PolicyLocked);
		expect(() => assertPolicyChange(document.scopes.app, { execute: false })).not.toThrow();
		const withoutLock = resolveSettings(
			schema,
			{ defaults: { theme: "light" } },
			{ defaults: { execute: true, theme: "dark", retries: 3 }, personal: { execute: true, theme: "dark" } },
		);
		expect(withoutLock.values).toEqual({ execute: true, theme: "dark", retries: 3 });
		expect(withoutLock.fields.theme.source).toBe("personal");
	});

	it.each([
		{ version: 2, scopes: {} },
		{ version: 1, scopes: { unknown: {} } },
		{ version: 1, scopes: { app: { defaults: { theme: "purple" } } } },
		{ version: 1, scopes: { app: { locks: { undeclared: true } } } },
		{ version: 1, scopes: { app: { locks: { execute: "no" } } } },
		{ version: 1, scopes: {}, extra: true },
	])("rejects an invalid policy as a whole: %j", (value) => {
		expect(() => read(value)).toThrow();
	});

	it("reloads a shared file, retains restrictions after damage or deletion, and recovers without changing personal data", async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-policy-"));
		onTestFinished(() => rm(dir, { recursive: true, force: true }));
		const path = join(dir, "managed.json");
		await writeFile(path, JSON.stringify({ version: 1, scopes: { app: { locks: { execute: false } } } }));
		const first = new PolicyFile(path, read, 0);
		const second = new PolicyFile(path, read, 0);
		const observed: string[] = [];
		first.subscribe(() => observed.push(first.state.status));
		await writeFile(path, JSON.stringify({ version: 1, scopes: { app: { locks: { execute: true } } } }));
		expect(first.read().scopes.app?.locks?.execute).toBe(true);
		expect(second.read().scopes.app?.locks?.execute).toBe(true);
		await writeFile(path, "{");
		expect(first.reload().status).toBe("stale");
		expect(first.read().scopes.app?.locks?.execute).toBe(true);
		await rm(path);
		expect(second.reload().status).toBe("stale");
		expect(second.read().scopes.app?.locks?.execute).toBe(true);
		expect(() => new PolicyFile(path, read)).toThrow();
		await mkdir(path);
		expect(() => new PolicyFile(path, read)).toThrow();
		await rm(path, { recursive: true });
		await writeFile(path, JSON.stringify({ version: 1, scopes: {} }));
		expect(first.reload().status).toBe("current");
		expect(first.read().scopes).toEqual({});
		expect(observed).toContain("stale");
		expect(observed.at(-1)).toBe("current");
	});

	it("detaches accepted policy data and refuses oversized or damaged initial documents", async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-policy-size-"));
		onTestFinished(() => rm(dir, { recursive: true, force: true }));
		const path = join(dir, "policy.json");
		await writeFile(path, JSON.stringify({ version: 1, scopes: { app: { locks: { execute: false } } } }));
		const file = new PolicyFile(path, read);
		const data = file.read();
		if (data.scopes.app?.locks) data.scopes.app.locks.execute = true;
		expect(file.read().scopes.app?.locks?.execute).toBe(false);
		await writeFile(path, " ".repeat(129 * 1024));
		expect(() => new PolicyFile(path, read)).toThrow();
		await writeFile(path, '{"version":1,"scopes":{"app":{"locks":{"execute":4}}}}');
		expect(() => new PolicyFile(path, read)).toThrow();
	});
});

it("does not turn a schema default into a lock or compare nested objects by key order", () => {
	const parse = policyReader({
		editor: Type.Object({
			enabled: Type.Boolean({ default: true }),
			layout: Type.Object({ a: Type.Integer(), b: Type.Integer() }),
		}),
	});
	const config = parse({ version: 1, scopes: { editor: { locks: { layout: { a: 0, b: 1 } } } } });
	const policy = config.scopes.editor;
	expect(policy?.locks).toEqual({ layout: { a: 0, b: 1 } });
	expect(() => assertPolicyChange(policy, { enabled: false, layout: { b: 1, a: 0 } })).not.toThrow();
});

it("retains existing locks if a replacement cannot be decoded as UTF-8", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-policy-encoding-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const path = join(dir, "policy.json");
	await writeFile(path, JSON.stringify({ version: 1, scopes: { app: { locks: { execute: false } } } }));
	const file = new PolicyFile(path, read);
	await writeFile(
		path,
		Buffer.concat([Buffer.from('{"version":1,"label":"'), Buffer.of(0xff), Buffer.from('","scopes":{}}')]),
	);
	expect(file.reload().status).toBe("stale");
	expect(file.read().scopes.app?.locks?.execute).toBe(false);
});

it("isolates failing observers and releases subscriptions on request", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-policy-events-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const path = join(dir, "policy.json");
	expect(() => new PolicyFile(path, read, -1)).toThrow(RangeError);
	await writeFile(path, "1");
	const file = new PolicyFile(path, (raw) => {
		if (typeof raw !== "number") throw raw;
		return raw;
	});
	const seen: number[] = [];
	const off = file.subscribe(() => {
		throw new Error("Panel stopped.");
	});
	const unsubscribe = file.subscribe(() => seen.push(file.read()));
	await writeFile(path, "2");
	expect(file.reload().status).toBe("current");
	off();
	await writeFile(path, "null");
	expect(file.reload()).toEqual({ status: "stale", error: "Policy reload failed." });
	unsubscribe();
	await writeFile(path, "3");
	expect(file.reload().status).toBe("current");
	expect(file.read()).toBe(3);
	expect(seen).toEqual([2, 2]);
});

it("retains locks when a replacement is truncated between stat and read", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-policy-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const path = join(dir, "managed.json");
	await writeFile(path, JSON.stringify({ version: 1, scopes: { app: { locks: { execute: false } } } }));
	const file = new PolicyFile(path, read, 60_000);
	await writeFile(path, JSON.stringify({ version: 1, scopes: {} }));
	const partial = vi.spyOn(fs, "readSync").mockReturnValueOnce(3);
	try {
		syncBuiltinESMExports();
		expect(file.reload()).toEqual({ status: "stale", error: "Policy changed while reading." });
		expect(file.read().scopes.app?.locks?.execute).toBe(false);
	} finally {
		partial.mockRestore();
		syncBuiltinESMExports();
	}
	expect(file.reload().status).toBe("current");
	expect(file.read().scopes).toEqual({});
});
