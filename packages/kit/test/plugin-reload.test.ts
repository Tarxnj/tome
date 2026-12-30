import { expect, it, vi } from "vitest";
import { PluginHost } from "@tome/kit/host";
import { definePlugin } from "@tome/kit/plugins";

const service = (name: string, version: string, requires: string[] = [], inherit?: string) =>
	definePlugin<void, string>({
		name,
		version,
		requires,
		reload: "live",
		roles: [{ id: "read", label: "Read", ...(inherit && { inherits: [inherit] }) }],
		start() {
			if (version === "broken") throw new Error(`setup refused ${name}`);
			return { handle: (key) => key === name + version };
		},
	});

it("commits healthy services around unrelated failures and leaves each dependent group intact", async () => {
	const host = new PluginHost<void, string>([
		service("colors", "1"),
		service("source", "1"),
		service("bridge", "1", ["source"]),
		service("charts", "1", ["bridge"]),
		service("reports", "1"),
		service("reader", "1"),
		service("tail", "1"),
	]);
	await host.start();
	try {
		const published: string[][] = [];
		host.subscribe(() =>
			published.push(
				host
					.snapshot()
					.filter((s) => s.revision === 2)
					.map((s) => s.plugin.name),
			),
		);
		await expect(
			host.reload([
				service("colors", "2"),
				service("charts", "broken"), // dropped old transitive dependency
				service("source", "2"),
				service("reports", "broken", [], "reader:read"), // new role dependency
				service("reader", "2"),
				service("tail", "2"),
			]),
		).rejects.toMatchObject({
			name: "PluginReloadError",
			updated: ["colors", "tail"],
			failed: [{ plugins: ["charts", "source"] }, { plugins: ["reports", "reader"] }],
		});
		for (const name of ["charts", "source", "reports", "reader", "bridge"])
			expect(await host.handle(`${name}1`)).toBe(true);
		expect(await host.handle("colors2")).toBe(true);
		expect(await host.handle("tail2")).toBe(true);
		expect(published.flat()).not.toContain("source");
		await host.reload([service("charts", "2", ["bridge"]), service("source", "2")]);
		expect(await host.handle("source2")).toBe(true);
		expect(await host.handle("charts2")).toBe(true);
	} finally {
		await host.close();
	}
});

it("isolates unsupported service versions without retiring their existing dependencies", async () => {
	const host = new PluginHost<void, string>([
		service("kit", "1"),
		service("graphs", "1", ["kit"]),
		service("search", "1"),
	]);
	await host.start();
	try {
		await expect(
			host.reload([service("search", "2"), { ...service("graphs", "2"), version: "" }, service("kit", "2")]),
		).rejects.toMatchObject({
			name: "PluginReloadError",
			updated: ["search"],
			failed: [{ plugins: ["graphs", "kit"], cause: expect.any(Error) }],
		});
		expect(await host.handle("graphs1")).toBe(true);
		expect(await host.handle("kit1")).toBe(true);
		expect(await host.handle("search2")).toBe(true);
	} finally {
		await host.close();
	}
});

it("keeps a requested atomic batch together even if it has no declared dependencies", async () => {
	const host = new PluginHost<void, string>([service("colors", "1"), service("charts", "1")]);
	await host.start();
	try {
		const initial = host.snapshot();
		const policy = { atomic: true };
		const pending = host.reload([service("colors", "2"), service("charts", "broken")], policy);
		policy.atomic = false;
		await expect(pending).rejects.toThrow("setup refused charts");
		expect(host.snapshot()).toBe(initial);
		await host.reload([service("colors", "2"), service("charts", "2")], { atomic: true });
		expect(host.snapshot().map((s) => s.revision)).toEqual([2, 2]);
	} finally {
		await host.close();
	}
});

it("isolates sibling changes under the same unchanged dependency and refuses ambiguous batches", async () => {
	const host = new PluginHost<void, string>([
		service("base", "1"),
		service("a", "1", ["base"]),
		service("b", "1", ["base"]),
	]);
	await host.start();
	try {
		const initial = host.snapshot();
		await expect(host.reload([service("a", "2"), service("b", "2"), service("b", "3")])).rejects.toThrow(
			/duplicate/i,
		);
		expect(host.snapshot()).toBe(initial);
		await expect(host.reload([service("a", "broken", ["base"]), service("b", "2", ["base"])])).rejects.toThrow(
			"setup refused a",
		);
		expect(await host.handle("a1")).toBe(true);
		expect(await host.handle("b2")).toBe(true);
	} finally {
		await host.close();
	}
});

it("keeps an incomplete installation isolated from a service inheriting a host role", async () => {
	const host = new PluginHost<void, string>([service("search", "1"), service("catalog", "1")]);
	await host.start();
	try {
		const search = definePlugin<void, string>({
			name: "search",
			version: "2",
			reload: "live",
			roles: [{ id: "reader", label: "Reader", inherits: ["viewer"] }],
			start: () => ({ handle: (request) => request === "find" }),
		});
		await expect(host.reload([service("catalog", "2", ["missing"]), search])).rejects.toMatchObject({
			updated: ["search"],
			failed: [
				{ plugins: ["catalog"], cause: expect.objectContaining({ message: "Service catalog requires missing" }) },
			],
		});
		expect(await host.handle("find")).toBe(true);
		expect(await host.handle("catalog1")).toBe(true);
	} finally {
		await host.close();
	}
});

it("disposes a prepared dependency if shutdown wins before its dependent starts", async () => {
	const host = new PluginHost<void, string>([service("base", "1"), service("chart", "1", ["base"])]);
	await host.start();
	const closed = vi.fn();
	const chart = vi.fn(() => ({}));
	const update = host.reload([
		{
			...service("base", "2"),
			start() {
				void host.close();
				return { close: closed };
			},
		},
		{ ...service("chart", "2", ["base"]), start: chart },
	]);
	await expect(update).rejects.toThrow("Host closed");
	await host.close();
	expect(chart).not.toHaveBeenCalled();
	expect(closed).toHaveBeenCalledOnce();
	expect(host.snapshot()).toEqual([]);
});

it("moves ownership and a dependent together without coupling an unrelated service", async () => {
	class Catalog extends PluginHost<void, string> {
		protected override reloadKeys(plugin: { name: string; version?: string }) {
			return (plugin.name === "old" && plugin.version === "1") || (plugin.name === "new" && plugin.version !== "1")
				? ["editor"]
				: [];
		}
	}
	const host = new Catalog([
		service("old", "1"),
		service("new", "1"),
		service("child", "1", ["new"]),
		service("stats", "1"),
	]);
	await host.start();
	try {
		await expect(
			host.reload([
				service("old", "2"),
				service("child", "broken", ["new"]),
				service("new", "2"),
				service("stats", "2"),
			]),
		).rejects.toMatchObject({ updated: ["stats"], failed: [{ plugins: ["old", "child", "new"] }] });
		expect(await host.handle("old1")).toBe(true);
		expect(await host.handle("new1")).toBe(true);
		expect(await host.handle("stats2")).toBe(true);
	} finally {
		await host.close();
	}
});

it("reports the live revisions even if a coordinator throws after publication", async () => {
	class Coordinated extends PluginHost<void, string> {
		protected override async coordinateReload(
			_context: unknown,
			changes: readonly { plugin: { name: string } }[],
			publish: () => void,
		) {
			publish();
			if (changes.some(({ plugin }) => plugin.name === "editor")) throw new Error("notification failed");
		}
	}
	const host = new Coordinated([service("editor", "1"), service("theme", "1")]);
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		await host.start();
		await expect(host.reload([service("editor", "2"), service("theme", "broken")])).rejects.toMatchObject({
			updated: ["editor"],
			failed: [{ plugins: ["theme"] }],
		});
		expect(warning).toHaveBeenCalledWith(expect.stringMatching(/editor.*notification failed/));
		expect(await host.handle("editor2")).toBe(true);
		await host.reload(service("theme", "2"));
		expect(host.status("editor")?.revision).toBe(2);
		expect(await host.handle("theme2")).toBe(true);
	} finally {
		warning.mockRestore();
		await host.close();
	}
});
