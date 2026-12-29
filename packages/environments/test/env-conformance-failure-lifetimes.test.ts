import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@tome/kit/context";
import { expect, test } from "vitest";
import { NodeExecutionEnv } from "../src/node/index.ts";
import type { ExecutionEnv, FileChange } from "../src/execution-env.ts";
import { registerEnvConformance, createEnvConformance, createExpectAssertions } from "../src/conformance/index.ts";

class WatchEnv extends NodeExecutionEnv {
	stops = 0;
	notifications = 0;
	readonly overflow: boolean;
	notify: ((change: FileChange) => void) | undefined;
	constructor(cwd: string, overflow: boolean) {
		super({ cwd });
		this.overflow = overflow;
	}
	override async watch(...[_targets, notify]: Parameters<NodeExecutionEnv["watch"]>) {
		this.notify = notify;
		return {
			ok: true as const,
			value: {
				mode: "polling" as const,
				stop: async () => {
					this.stops++;
					this.notify = undefined;
				},
			},
		};
	}
	override async writeFile(...args: Parameters<NodeExecutionEnv["writeFile"]>) {
		const result = await super.writeFile(...args);
		if (result.ok && this.overflow && this.notify) {
			this.notifications++;
			this.notify({ kind: "overflow" });
		}
		return result;
	}
}

test.each([false, true])("environment conformance releases a watcher after delivery, overflow=%s", async (overflow) => {
	const directory = await mkdtemp(join(tmpdir(), "tome-watch-check-")),
		env = new WatchEnv(directory, overflow);
	try {
		const selected = createEnvConformance({
			assertions: createExpectAssertions(expect),
			withEnv: (use) => use(env),
			symlinks: false,
		}).find((check) => check.name === "watch reports a missing target whose ancestors are created");
		if (!selected) throw new Error("Missing watched ancestor case");
		if (overflow) await selected.run();
		else await expect(selected.run()).rejects.toThrow(/No change reported.*AGENTS\.md/);
		expect(env.stops).toBe(1);
		expect(env.notifications).toBe(overflow ? 1 : 0);
		expect(await env.readTextFile("a/b/c/AGENTS.md", context)).toEqual({ ok: true, value: "x" });
	} finally {
		await env.cleanup(context);
		await rm(directory, { recursive: true, force: true });
	}
});

test("reports missing optional filesystem operations when their checks are enabled", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-list-check-")),
		env = new NodeExecutionEnv({ cwd: directory });
	const limited: ExecutionEnv = new Proxy(env, {
		get(target, name) {
			if (name === "listFiles" || name === "createFile") return undefined;
			const value: unknown = Reflect.get(target, name);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
	try {
		const checks = createEnvConformance({
			assertions: createExpectAssertions(expect),
			withEnv: (use) => use(limited),
			createFile: true,
			listFiles: true,
			symlinks: false,
		});
		for (const method of ["listFiles", "createFile"]) {
			const selected = checks.find((check) => check.name.startsWith(method));
			if (!selected) throw new Error(`Missing optional ${method} case`);
			await expect(selected.run()).rejects.toThrow(`The environment does not implement ${method}`);
		}
		expect(await env.exists("a/b/c.txt", context)).toEqual({ ok: true, value: true });
	} finally {
		await env.cleanup(context);
		await rm(directory, { recursive: true, force: true });
	}
});

test("registers default checks and verifies a polling adapter stops after being closed twice", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-default-check-")),
		env = new WatchEnv(directory, false);
	try {
		const tests = new Map<string, () => Promise<void>>();
		registerEnvConformance(
			{ describe: (_, body) => body(), it: (name, run) => tests.set(name, run), expect },
			"polling",
			(use) => use(env),
		);
		const run = tests.get("watch stops reporting once closed");
		if (!run) throw new Error("Missing watcher check");
		await run();
		expect(env.stops).toBe(2);
		expect([...tests.keys()].some((name) => name.startsWith("listFiles"))).toBe(false);
	} finally {
		await env.cleanup(context);
		await rm(directory, { recursive: true, force: true });
	}
});

test("the conformance suite detects a watcher that delivers after stop", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-polling-check-"));
	const env = new WatchEnv(cwd, true);
	const watch = env.watch.bind(env);
	env.watch = async (...args) => {
		const result = await watch(...args);
		result.value.stop = async () => {
			env.stops++;
		};
		return result;
	};
	try {
		const check = createEnvConformance({
			assertions: createExpectAssertions(expect),
			withEnv: (use) => use(env),
		}).find((x) => x.name === "watch stops reporting once closed");
		if (!check) throw new Error("Missing watcher check");
		await expect(check.run()).rejects.toThrow();
		expect(env.stops).toBe(2);
		expect(env.notifications).toBe(1);
	} finally {
		await env.cleanup(context);
		await rm(cwd, { recursive: true, force: true });
	}
});
