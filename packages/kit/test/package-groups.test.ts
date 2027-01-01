import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pluginRequirements, resolvePluginGroup } from "../src/host/package-group.ts";
import { expect, it, vi } from "vitest";
import { meetsMinimum, ModulePackages, RevisionStore } from "@tome/kit/plugins/node";
import { packageDirectory, packageRegistry, packageRepository } from "./support/package-fixtures.ts";

function dependency(name: string, version = "1.0.0") {
	return { name, source: { kind: "npm", name, version } };
}
function fixture(name: string, ...requires: object[]) {
	return {
		name,
		version: "1.0.0",
		files: { "plugin.js": `export default {name:"${name}"}` },
		tome: { apiVersion: 1 as const, entry: "plugin.js", requires },
	};
}

it("checks exact, prerelease and large package versions without rounding or evaluating labels", () => {
	expect(meetsMinimum("1.0.0-rc1+release", "1.0.0")).toBe(false);
	expect(meetsMinimum("1.0.0+build.1", "1.0.0")).toBe(true);
	expect(meetsMinimum("1.27.0", "1.9.20")).toBe(true);
	expect(meetsMinimum("1.0.9007199254740992", "1.0.9007199254740993")).toBe(false);
	expect(meetsMinimum("1.0", "1.0.0")).toBe(false);
	expect(meetsMinimum("1.2.3.4", "1.2.3")).toBe(false);
	expect(meetsMinimum("next", "1.0.0")).toBe(false);
	expect(meetsMinimum("2.0.0", "1.0.0-beta")).toBe(false);
});

it("prepares a shared prerequisite only once and publishes the reviewed group in dependency order", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([
		fixture("dashboard", dependency("mail"), dependency("notes")),
		fixture("mail", dependency("calendar")),
		fixture("notes", dependency("calendar")),
		fixture("calendar"),
	]);
	const packages = new ModulePackages(data);
	const target = { ...dependency("dashboard").source, registry };
	const group = await packages.stageGroup(target);
	expect(group.map((p) => p.name)).toEqual(["calendar", "mail", "notes", "dashboard"]);
	expect(packages.list()).toEqual([]);
	const [first] = group;
	if (!first) throw new Error("Missing review");
	expect(first.source).toMatchObject({ registry });
	const revisions = new RevisionStore(data);
	packages.acceptGroup(group, (offers) => {
		expect(offers.map((x) => x.review.name)).toEqual(["calendar", "mail", "notes", "dashboard"]);
		for (const { path, review } of offers) {
			const hash = revisions.stage(review.id, readFileSync(path, "utf8"));
			revisions.publish(review.id, { enabled: true, hash }, { action: "install", outcome: "applied" });
		}
	});
	expect(
		new ModulePackages(data)
			.list()
			.map((x) => x.review.name)
			.sort(),
	).toEqual(["calendar", "dashboard", "mail", "notes"]);
	expect(new RevisionStore(data).read(first.id)?.enabled).toBe(true);
});

it("recovers an interruption before a first install writes its offers", async () => {
	const data = await packageDirectory();
	const base = join(data, "modules", "packages");
	mkdirSync(base, { recursive: true });
	writeFileSync(
		join(base, "pending-install.json"),
		JSON.stringify([
			{
				id: "a".repeat(64),
				revision: "b".repeat(64),
				offer: null,
				selection: null,
			},
		]),
	);
	const packages = new ModulePackages(data);
	packages.clearPending();
	packages.clearPending();
	expect(packages.list()).toEqual([]);
	expect(existsSync(join(base, "pending-install.json"))).toBe(false);
});

it("restores the previous selection on the first cold open after the publishing process exits", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([fixture("reading", dependency("notes")), fixture("notes")]);
	const packages = new ModulePackages(data);
	const original = await packages.stage({ ...dependency("notes").source, registry });
	packages.accept(original.stage, original.revision);
	const modules = new RevisionStore(data);
	modules.publish(original.id, { enabled: false }, { action: "disable", outcome: "applied" });
	const before = modules.read(original.id);
	const pins = await packages.stageGroup({ ...dependency("reading").source, registry });
	const child = spawnSync(
		process.execPath,
		[
			"--conditions=source",
			"--input-type=module",
			"-e",
			`
		import { ModulePackages, RevisionStore } from "@tome/kit/plugins/node";
		import { readFileSync } from "node:fs";
		const {data,pins} = JSON.parse(readFileSync(0,"utf8"));
		new ModulePackages(data).acceptGroup(pins, ([{review}])=>{
			new RevisionStore(data).publish(review.id, { enabled:true,hash:review.moduleRevision }, {action:"install",outcome:"applied"});
			process.exit(54);
		});
	`,
		],
		{ input: JSON.stringify({ data, pins }), encoding: "utf8", timeout: 20000 },
	);
	expect(child.status, child.stderr).toBe(54);
	expect(modules.read(original.id)?.enabled).toBe(true);
	const reopened = new ModulePackages(data);
	reopened.clearPending();
	expect(reopened.list().map(({ review }) => review)).toEqual([original]);
	expect(new RevisionStore(data).read(original.id)).toEqual(before);
	for (const { id, revision } of pins)
		expect(existsSync(join(data, "modules", "packages", "accepted", id, revision))).toBe(false);
}, 30000);

it("checks Git pins across diamond dependencies and bounds the entire graph", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([fixture("reader")]);
	const root = await new ModulePackages(data).stage({ ...dependency("reader").source, registry });
	const git = (name: string, hash = "a") => ({
		name,
		source: { kind: "git" as const, repository: `https://github.com/example/${name}`, commit: hash.repeat(40) },
	});
	const edges = pluginRequirements(root.source, [git("one"), git("two")]);
	const group = { ...root, requiredPlugins: edges };
	const visit = (revision: string) =>
		resolvePluginGroup(group, async (source) => {
			if (source.kind !== "git") throw new Error("Expected a Git package");
			const name = source.repository.split("/").at(-1);
			const edge = pluginRequirements(root.source, [git("common")])[0];
			if (!name || !edge) throw new Error("Missing package");
			const id = edges.find((entry) => entry.name === name)?.id ?? edge.id;
			const requiredPlugins =
				name === "common" ? [] : pluginRequirements(source, [git("common", name === "two" ? revision : "a")]);
			return { ...root, name, id, source, requiredPlugins };
		});
	expect((await visit("a")).map((x) => x.name)).toEqual(["common", "one", "two", "reader"]);
	await expect(visit("b")).rejects.toThrow("Conflicting revisions");
	const children = pluginRequirements(
		root.source,
		Array.from({ length: 32 }, (_, i) => git(`part-${i}`)),
	);
	const more = pluginRequirements(root.source, [git("extra")]);
	await expect(
		resolvePluginGroup({ ...root, requiredPlugins: children }, async (source) => {
			const child = children.find((c) => c.source === source);
			if (!child) throw new Error("Unexpected download");
			return { ...root, ...child, requiredPlugins: child.name === "part-31" ? more : [] };
		}),
	).rejects.toThrow(/at most 32/);
});

it("rolls back all offer and selection pointers after an interrupted group save", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([fixture("reading", dependency("notes")), fixture("notes")]);
	const packages = new ModulePackages(data);
	const modules = new RevisionStore(data);
	const target = { ...dependency("reading").source, registry };
	const original = await packages.stage({ ...dependency("notes").source, registry });
	packages.accept(original.stage, original.revision);
	modules.publish(original.id, { enabled: false }, { action: "disable", outcome: "applied" });
	const before = modules.read(original.id);
	const group = await packages.stageGroup(target);
	expect(() =>
		packages.acceptGroup(group, () => {
			for (const item of group)
				modules.publish(
					item.id,
					{ enabled: true, hash: item.moduleRevision },
					{ action: "install", outcome: "applied" },
				);
			throw new Error("Write interrupted");
		}),
	).toThrow("Write interrupted");
	const reopened = new ModulePackages(data);
	reopened.clearPending();
	expect(reopened.list().map((x) => x.review.revision)).toEqual([original.revision]);
	for (const item of group) expect(modules.read(item.id)).toEqual(item.id === original.id ? before : undefined);
	expect(existsSync(join(data, "modules", "packages", "accepted", original.id, original.revision))).toBe(true);
});
it("keeps the original offer when the review is repeated or a publisher tries to finish later", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([fixture("calendar")]);
	const packages = new ModulePackages(data);
	const group = await packages.stageGroup({ ...dependency("calendar").source, registry });
	expect(() => packages.acceptGroup([...group, ...group], () => {})).toThrow("Duplicate");
	let invoked = false;
	const asyncPublish = async () => {
		invoked = true;
	};
	expect(() => packages.acceptGroup(group, asyncPublish)).toThrow("synchronous");
	expect(invoked).toBe(false);
	expect(packages.list()).toEqual([]);
	packages.acceptGroup(group, () => {});
	expect(packages.list().map((entry) => entry.review)).toEqual(group);
});

it("abandons a group when a publisher returns a promise and keeps other reviews usable", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([fixture("books"), fixture("search")]);
	using warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const packages = new ModulePackages(data);
	const [group, other] = await Promise.all(
		["books", "search"].map((name) => packages.stageGroup({ ...dependency(name).source, registry })),
	);
	if (!group || !other) throw new Error("Missing review");
	expect(() =>
		packages.acceptGroup(group, () => {
			expect(() => packages.acceptGroup(other, () => {})).toThrow(/recovering/);
			return Promise.reject(new Error("too late"));
		}),
	).toThrow("synchronous");
	await Promise.resolve();
	expect(warning).toHaveBeenCalledWith(expect.stringContaining("after rollback"));
	expect(packages.list()).toEqual([]);
	packages.acceptGroup(other, () => {});
	expect(packages.list().map((x) => x.review)).toEqual(other);
});

it("rejects ambiguous and off-registry dependencies before installing a group", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([
		fixture("calendar"),
		fixture("notes", { name: "calendar", source: dependency("another").source }),
		fixture("dashboard", dependency("calendar"), dependency("notes")),
		fixture("readers", dependency("calendar"), dependency("calendar")),
		fixture("charts", {
			name: "calendar",
			source: { ...dependency("calendar").source, registry: "https://registry.example.org/" },
		}),
	]);
	const packages = new ModulePackages(data);
	for (const [name, issue] of [
		["readers", /Repeated/],
		["charts", /selected registry/],
		["dashboard", /Conflicting sources/],
	] as const)
		await expect(packages.stageGroup({ ...dependency(name).source, registry })).rejects.toThrow(issue);
	expect(packages.list()).toEqual([]);
	expect(readdirSync(join(data, "modules", "packages", "pending"))).toEqual([]);
});

it("reports a cleanup failure without abandoning the remaining stages or replacing the original error", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([
		fixture("reading", dependency("notes")),
		fixture("notes", dependency("reading")),
	]);
	const packages = new ModulePackages(data);
	using _fail = vi.spyOn(packages, "discard").mockImplementationOnce(() => {
		throw new Error("Busy staging directory");
	});
	using warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	await expect(packages.stageGroup({ ...dependency("reading").source, registry })).rejects.toThrow(/cycl/i);
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("Busy staging directory"));
	expect(readdirSync(join(data, "modules", "packages", "pending"))).toHaveLength(1);
});

it("rejects a changed prerequisite before accepting any code", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([fixture("reading", dependency("notes")), fixture("notes")]);
	const packages = new ModulePackages(data);
	const group = await packages.stageGroup({ ...dependency("reading").source, registry });
	const [required] = group;
	if (!required) throw new Error("No required plugin");
	writeFileSync(join(data, "modules", "packages", "pending", required.stage, "module.mjs"), "unexpected");
	expect(() =>
		packages.acceptGroup(group, () => {
			throw Error("unexpected call");
		}),
	).toThrow(/changed/);
	expect(packages.list()).toEqual([]);
});

it("rejects dependency cycles, conflicting pins and local file sources, and removes partial reviews", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([
		fixture("a", dependency("b")),
		fixture("b", dependency("a")),
		fixture("c", dependency("d"), dependency("e")),
		fixture("d"),
		fixture("e", dependency("d", "2.0.0")),
		fixture("old", { ...dependency("d"), minimumVersion: "2.0.0" }),
	]);
	const packages = new ModulePackages(data);
	for (const [name, error] of [
		["a", /cycle/],
		["c", /conflict/i],
		["old", /requires.*2.0.0/i],
	] as const) {
		await expect(packages.stageGroup({ ...dependency(name).source, registry })).rejects.toThrow(error);
	}
	const { repo, commit } = await packageRepository({
		manifest: {
			tome: {
				apiVersion: 1,
				entry: "plugin.mjs",
				requires: [{ name: "d", source: { kind: "git", repository: data, commit: "1".repeat(40) } }],
			},
		},
	});
	await expect(packages.stageGroup({ kind: "git", repository: repo, commit })).rejects.toThrow(/source|HTTPS/i);
	expect(readdirSync(join(data, "modules", "packages", "pending"))).toEqual([]);
});

it("restores the previous selection on reopen after a process stops during publication", async () => {
	const data = await packageDirectory();
	const { registry } = await packageRegistry([fixture("reading", dependency("notes")), fixture("notes")]);
	const packages = new ModulePackages(data);
	const group = await packages.stageGroup({ ...dependency("reading").source, registry });
	const [first] = group;
	if (!first) throw Error("Missing group");
	const { spawnSync } = await import("node:child_process");
	const child = spawnSync(
		process.execPath,
		[
			"--conditions=source",
			"--input-type=module",
			"-e",
			`
   import {ModulePackages,RevisionStore} from "@tome/kit/plugins/node";
   const store=new RevisionStore(process.argv[1]);
   const packages=new ModulePackages(process.argv[1]);
   let input="";
   for await (const chunk of process.stdin)input+=chunk;
   packages.acceptGroup(JSON.parse(input),([{review}])=>{
    store.publish(review.id,{hash:review.moduleRevision,enabled:true},{action:"install",outcome:"applied"});
    process.exit(17);
   })
 `,
			data,
		],
		{ input: JSON.stringify(group), encoding: "utf8", timeout: 20000 },
	);
	expect(child.status, child.stderr).toBe(17);
	const store = new RevisionStore(data);
	expect(store.read(first.id)?.enabled).toBe(true);
	const fresh = new ModulePackages(data);
	fresh.clearPending();
	fresh.clearPending();
	expect(fresh.list()).toEqual([]);
	expect(store.read(first.id)).toBeUndefined();
});
