import { describe, expect, it } from "vitest";
import {
	extractErrorMeta,
	JournaledStepError,
	readSignalWake,
	recordStepKey,
	snapshotRunOptions,
	workflowVersionGate,
	snapshotSignalWait,
	snapshotSignalOptions,
	resolveActivity,
	readChildSelection,
	readChildOutcome,
	readTrace,
	persistedTaskGraph,
	prepareSignal,
	compareRecordKeys,
	decodeScheduleSpec,
	decodeScheduleRecord,
	taskGraph,
	taskTree,
	validateWorkflowMigration,
	decodeSignalSubscriptions,
	decodeJournalEntry,
	buildWorkflowMigration,
	decodeRunOutcome,
	registerWorkflowDefinitions,
	selectWorkflowVersion,
	type WorkflowDefinition,
} from "@tome/core/engine";

describe("shared engine records", () => {
	it("rejects journal rows from another run before handing history to an upgrade", async () => {
		const run = {
			run_id: "private",
			workflow: "review",
			version: "1",
			input_json: "null",
			definition_revision: null,
			signal_schemas_json: null,
			supervision: null,
		};
		const record = {
			run_id: "sibling",
			step_key: "approval",
			kind: "signal",
			activity: null,
			status: "ok",
			value_json: "true",
			created_at: 100n,
		};
		await expect(
			buildWorkflowMigration(run, [record], [], {
				toVersion: 2,
				migrate: () => {
					throw new Error("unexpected access");
				},
				targetDefinition: () => undefined,
			}),
		).rejects.toThrow("different run");
	});
	it.each(["\ud800", "\0"])("rejects journal keys that cannot round-trip through SQL text (%j)", (key) => {
		for (const field of ["runId", "workflow", "concurrencyKey"]) {
			expect(() => snapshotRunOptions({ runId: "run", workflow: "review", input: null, [field]: key })).toThrow(
				TypeError,
			);
		}
		expect(() => recordStepKey(new Set(), "run", `step:${key}`)).toThrow(/stepKey/);
		expect(() => workflowVersionGate("review", key, 1, 2)).toThrow(/changeId/);
	});
	it("dispatches only owned activities and reports synchronous failures through the awaited result", async () => {
		const failure = new Error("budget exceeded");
		const handlers = {
			read: (input: number) => Promise.resolve(input + 1),
			fail: () => {
				throw failure;
			},
		};
		const context = { runId: "job", stepKey: "read", attempt: 1, signal: new AbortController().signal };
		expect(resolveActivity(handlers, "toString")).toBeUndefined();
		Object.defineProperty(handlers, "removed", { value: null });
		expect(resolveActivity(handlers, "removed")).toBeUndefined();
		await expect(resolveActivity(handlers, "read")?.(3, context)).resolves.toBe(4);
		await expect(resolveActivity(handlers, "fail")?.(null, context)).rejects.toBe(failure);
	});
	it("respects an explicit version even when a higher one was registered first", () => {
		const versions = new Map<number, WorkflowDefinition>(
			[3, 1, 2].map((version) => [
				version,
				{
					name: "review",
					version,
					async run() {
						return version;
					},
				},
			]),
		);
		expect(selectWorkflowVersion(versions)?.version).toBe(3);
		expect(selectWorkflowVersion(versions, 1)?.version).toBe(1);
		expect(selectWorkflowVersion(versions, 4)).toBeUndefined();
		expect(selectWorkflowVersion(undefined)).toBeUndefined();
	});
	it.each([
		["name", "  "],
		["run", undefined],
		["supervision", "wait"],
		["migrate", true],
		["signals", false],
		["version", null],
	] as const)("rejects invalid %s before installing any workflow in a batch", (field, value) => {
		const registry = new Map<string, Map<number, WorkflowDefinition>>();
		const original = { name: "job", run: async () => "current" };
		registerWorkflowDefinitions(registry, [original]);
		const invalid = { ...original, name: "next" };
		Reflect.set(invalid, field, value);
		expect(() =>
			registerWorkflowDefinitions(registry, [{ ...original, run: async () => "changed" }, invalid]),
		).toThrow(field);
		expect(registry.size).toBe(1);
		expect(selectWorkflowVersion(registry.get("job"))).toBe(original);
	});
	it("keeps unfinished work distinct from a completed null result", () => {
		const row = { status: "completing", output_json: null, error_json: null, cancel_reason: null };
		expect(decodeRunOutcome(row)).toBeUndefined();
		expect(decodeRunOutcome({ ...row, status: "failed" })).toEqual({
			status: "failed",
			error: { message: "Run failed" },
		});
		expect(decodeRunOutcome({ ...row, status: "cancelled" })).toStrictEqual({ status: "cancelled" });
		expect(decodeRunOutcome({ ...row, status: "completed" })).toEqual({ status: "completed", value: null });
		expect(decodeRunOutcome({ ...row, status: "cancelled", cancel_reason: "withdrawn" })).toEqual({
			status: "cancelled",
			reason: "withdrawn",
		});
		expect(
			decodeRunOutcome({
				...row,
				status: "failed",
				error_json: JSON.stringify({ message: "timeout", code: "TIMEOUT" }),
			}),
		).toEqual({ status: "failed", error: { message: "timeout", code: "TIMEOUT" } });
		expect(() =>
			decodeRunOutcome({ ...row, status: "failed", error_json: JSON.stringify({ name: 4, message: "x" }) }),
		).toThrow("Invalid stored run error");
	});
	it("checks stored waits and schedules before waking a run", () => {
		const wait = [{ signal: "ready", key: "b" }];
		expect(decodeSignalSubscriptions(JSON.stringify(wait))).toEqual(wait);
		for (const bad of [null, {}, [null], [{ signal: "go" }], [{ key: false, signal: "x" }]])
			expect(() => decodeSignalSubscriptions(JSON.stringify(bad))).toThrow(/signal/);
		for (const bad of [{ kind: "interval", everyMs: 0 }, { kind: "cron", expression: 3 }, { kind: "later" }, null])
			expect(() => decodeScheduleSpec(JSON.stringify(bad))).toThrow(/schedule/i);
		const spec = { kind: "cron", expression: "* * * * *", timezone: "UTC" };
		expect(decodeScheduleSpec(JSON.stringify(spec))).toEqual(spec);
		expect(decodeScheduleSpec('{"kind":"interval","everyMs":100}')).toEqual({ kind: "interval", everyMs: 100 });
	});
	it("reads integer timestamps from either SQL driver without silently rounding large values", () => {
		const row = {
			run_id: "r",
			step_key: "a",
			activity: null,
			kind: "step",
			value_json: "0",
			status: "ok",
			created_at: "0",
		};
		for (const date of [0, "0", 0n])
			expect(decodeJournalEntry({ ...row, created_at: date })).toEqual({
				runId: "r",
				stepKey: "a",
				kind: "step",
				value: 0,
				status: "ok",
				createdAt: 0,
			});
		for (const date of ["99999999999999999999", " ", "bad", 1.5, "0x20", "1e3", "1.00000000000000001"])
			expect(() => decodeJournalEntry({ ...row, created_at: date })).toThrow(/integer/);
	});
	it("orders document and task keys by code point across the UTF-16 boundary", () => {
		expect(["a🌎", "a\uE000", "a", "b"].sort(compareRecordKeys)).toEqual(["a", "a\uE000", "a🌎", "b"]);
	});
});

describe("persisted waits", () => {
	it("only accepts results from the children and signal keys that were awaited", () => {
		const outcome = { status: "completed", value: 0 } as const;
		expect(readChildOutcome(outcome)).toEqual(outcome);
		expect(readChildSelection({ runId: "expected", outcome }, ["expected"])).toEqual({ runId: "expected", outcome });
		expect(() => readChildSelection({ runId: "unrelated", outcome }, ["expected"])).toThrow(/child/i);
		expect(() => readChildSelection({ runId: "expected", outcome: { status: "completed" } }, ["expected"])).toThrow(
			/outcome/i,
		);
		expect(() => readChildOutcome({ status: "cancelled", value: true })).toThrow(/outcome/i);
		const subscription = { signal: "amount", key: "first" };
		const value = { kind: "signal", ...subscription, value: false };
		expect(readSignalWake(value, [subscription])).toEqual(value);
		expect(readSignalWake({ kind: "timeout" }, [])).toEqual({ kind: "timeout" });
		for (const invalid of [
			null,
			{},
			{ kind: "signal", ...subscription },
			{ ...value, key: "second" },
			{ ...value, signal: "other" },
		] as const) {
			expect(() => readSignalWake(invalid, [subscription])).toThrow(/signal/i);
		}
	});
	it("preserves trace strings and rejects malformed tags", () => {
		expect(readTrace({ sample: "true" })).toEqual({ sample: "true" });
		for (const bad of [[], null, 3, { sample: false }] as const) expect(() => readTrace(bad)).toThrow(/trace/i);
	});
	it("checks the saved declaration and fails closed on damaged schema metadata", () => {
		const options = { signal: "sum", key: "item", runId: "one", payload: 4 };
		const validator = {
			name: "sum",
			version: 2,
			parse() {
				return 5;
			},
		};
		const declared = JSON.stringify([{ name: "sum", version: 2 }]);
		const copy = structuredClone;
		expect(prepareSignal({ ...options, validator }, undefined, declared, copy)).toEqual({ payload: 5, validated: 1 });
		expect(prepareSignal({ ...options, validator }, undefined, null, copy)).toEqual({ payload: 5, validated: 0 });
		expect(() => prepareSignal(options, undefined, declared, copy)).toThrow(/validation/);
		for (const bad of ["{}", "[null]", '[{"name":"sum","version":"2"}]', '[{"name":"sum"},{"name":"sum"}]']) {
			expect(() => prepareSignal(options, undefined, bad, copy)).toThrow(/signal/i);
		}
	});
});

it("records a useful failure when an activity throws an object that cannot be formatted", () => {
	for (const value of [
		Object.create(null),
		Object.defineProperty(new Error("problem"), "code", {
			get() {
				throw new Error("no code");
			},
		}),
	]) {
		expect(extractErrorMeta(value).message).toBeTruthy();
	}
	for (const raw of [null, [], { message: 2, name: false, code: {} }]) {
		expect(JournaledStepError.restore(raw)).toMatchObject({ message: "Step failed", name: "JournaledStepError" });
	}
});

it("validates signal definitions before replacing a workflow", () => {
	const registry = new Map<string, Map<number, WorkflowDefinition>>();
	const original = { name: "job", run: async () => "current" };
	registerWorkflowDefinitions(registry, [original]);
	const signal = { name: "ready", parse: () => true };
	for (const invalid of [
		{ ...signal, name: " " },
		{ ...signal, version: 0 },
		{ ...signal, version: NaN },
	]) {
		expect(() => registerWorkflowDefinitions(registry, [{ ...original, signals: [invalid] }])).toThrow(/signal/i);
	}
	const missing = { ...signal };
	Reflect.deleteProperty(missing, "parse");
	expect(() => registerWorkflowDefinitions(registry, [{ ...original, signals: [missing] }])).toThrow(/signal/i);
	expect(selectWorkflowVersion(registry.get("job"))).toBe(original);
});

it("waits on the signal address that passed validation", () => {
	const names = ["ready", "\0"];
	const keys = ["one", "\ud800"];
	const address = {
		get signal() {
			return names.shift() ?? "";
		},
		get key() {
			return keys.shift() ?? "";
		},
	};
	expect(snapshotSignalWait("approval", [address]).subscriptions).toEqual([{ signal: "ready", key: "one" }]);
});

it("rejects malformed text before a signal address reaches a storage adapter", () => {
	const valid = { runId: "run", signal: "ready", key: "one", payload: true };
	for (const invalid of ["\ud800", "a\0b"]) {
		for (const field of ["runId", "signal", "key"]) {
			const address = { ...valid, [field]: invalid };
			expect.soft(() => snapshotSignalOptions(address)).toThrow(TypeError);
			if (field !== "runId") expect.soft(() => snapshotSignalWait("step", [address])).toThrow(TypeError);
		}
	}
});

it.each(["drain", "manual", null])(
	"reports implicit child waits only while draining, supervision=%s",
	(supervision) => {
		const parent = {
			run_id: "parent",
			workflow: "process",
			status: "completing",
			conversation_id: 1,
			parent_run_id: null,
			parent_close_policy: null,
			supervision,
			wake_at: null,
			waiting_signals_json: null,
		};
		const child = { ...parent, run_id: "child", parent_run_id: "parent", status: "running" };
		const graph = persistedTaskGraph([parent, child], []);
		expect(graph.nodes.find((node) => node.runId === "parent")?.blocked).toEqual(
			supervision === "drain" ? [{ kind: "children", runIds: ["child"] }] : [{ kind: "unknown" }],
		);
	},
);

it("validates stored waits before publishing activity with a decoded deadline", () => {
	const row = {
		run_id: "job",
		workflow: "wait",
		status: "suspended",
		conversation_id: 3,
		parent_run_id: null,
		parent_close_policy: null,
		supervision: null,
		wake_at: "47855",
		waiting_signals_json: null,
	};
	expect(persistedTaskGraph([row], []).nodes[0]?.blocked).toEqual([{ kind: "sleep", until: 47855 }]);
	for (const wakeAt of ["not a date", "  ", "9007199254740992"]) {
		expect(() => persistedTaskGraph([{ ...row, wake_at: wakeAt }], [])).toThrow(/integer/);
	}
	for (const waitingActivitiesJson of ["{}", '["ok",false]', '[""]']) {
		expect(() => persistedTaskGraph([{ ...row, waiting_activities_json: waitingActivitiesJson }], [])).toThrow(
			/activity/,
		);
	}
});

it("rejects an unknown child policy before the run reaches storage", () => {
	const child = { runId: "child", workflow: "report", input: null };
	for (const parentClosePolicy of ["cancel", "abandon"] as const) {
		const request = { ...child, parentClosePolicy };
		expect(snapshotRunOptions(request)).toEqual(request);
	}
	expect(() => Reflect.apply(snapshotRunOptions, undefined, [{ ...child, parentClosePolicy: "detached" }])).toThrow(
		/parent close policy/i,
	);
});

it("keeps a run's admission constraints during an offline migration and refuses a failed version gate", async () => {
	const saved = {
		run_id: "job",
		workflow: "review",
		version: "1",
		input_json: "true",
		definition_revision: "revision",
		signal_schemas_json: '[{"name":"ready"}]',
		supervision: "drain",
	};
	const gate = { stepKey: "version:review", kind: "version", value: 1 };
	const migrate = (status: "err" | "ok") =>
		buildWorkflowMigration(saved, [], [], {
			toVersion: 2,
			targetDefinition: () => undefined,
			migrate: () => ({ journal: [{ ...gate, status }] }),
		});
	await expect(migrate("err")).rejects.toThrow("Invalid version gate");
	await expect(migrate("ok")).resolves.toMatchObject({
		revision: saved.definition_revision,
		nextSignalSchemasJson: saved.signal_schemas_json,
		nextSupervision: "drain",
		nextInputJson: "true",
		seenKeys: new Set(["version:review"]),
	});
});

it.each(["then", "signals"])("does not invoke a migration result's %s accessor", (property) => {
	let reads = 0;
	const result = Object.defineProperty({ input: true }, property, {
		enumerable: true,
		get() {
			reads++;
			return undefined;
		},
	});
	expect(() => validateWorkflowMigration(result)).toThrow(/strict JSON/);
	expect(reads).toBe(0);
});

it("rejects async migrations synchronously and observes the late rejection", async () => {
	const pending = Promise.withResolvers<never>();
	const result = Object.assign(pending.promise, { input: true });
	expect(() => validateWorkflowMigration(result)).toThrow("synchronously");
	pending.reject(new Error("late failure"));
	await new Promise<void>((resolve) => setImmediate(resolve));
});

it("does not duplicate cyclic ownership or publish invalid conversation links", () => {
	const row = { workflow: "work", status: "running", blocked: [] } as const;
	const records = [
		{ ...row, runId: "a", parentRunId: "b", input: { conversationId: 0 } },
		{ ...row, runId: "b", parentRunId: "a", input: { conversationId: 8 } },
	];
	expect(taskTree(records, "a").nodes).toEqual(records);
	const { nodes } = taskGraph(records);
	expect(nodes[0]).not.toHaveProperty("conversationId");
	expect(nodes[1]?.conversationId).toBe(8);
});

it("keeps a schedule's concurrency group and rejects malformed metadata or lossy SQL integers", () => {
	const row = {
		schedule_id: "nightly",
		spec_json: '{"kind":"interval","everyMs":100}',
		workflow: "collect",
		version: null,
		input_json: "null",
		concurrency_key: "same-job",
		overlap: "skip",
		misfire: "fire_once",
		paused: 0,
		next_run_at: "101",
		last_run_at: null,
		last_run_id: null,
		run_count: 0,
		max_runs: null,
		metadata_json: '{"group":"audit"}',
		created_at: 1n,
		updated_at: 1n,
	} as const;
	expect(decodeScheduleRecord(row)).toMatchObject({
		concurrencyKey: "same-job",
		metadata: { group: "audit" },
		nextRunAt: 101,
	});
	for (const metadataJson of ["null", "false", "[]"])
		expect(() => decodeScheduleRecord({ ...row, metadata_json: metadataJson })).toThrow("Invalid schedule metadata");
	const large = BigInt(Number.MAX_SAFE_INTEGER);
	expect(decodeScheduleRecord({ ...row, version: large, max_runs: String(large), paused: "1" })).toMatchObject({
		version: Number.MAX_SAFE_INTEGER,
		maxRuns: Number.MAX_SAFE_INTEGER,
		paused: true,
	});
	for (const invalid of [
		{ version: large + 2n },
		{ version: 0 },
		{ max_runs: String(large + 2n) },
		{ max_runs: -1 },
		{ run_count: -1 },
		{ paused: 2 },
		{ next_run_at: "1e3" },
		{ last_run_at: 2.5 },
		{ created_at: large + 2n },
		{ updated_at: "" },
	]) {
		expect.soft(() => decodeScheduleRecord({ ...row, ...invalid })).toThrow(/integer|paused|count/i);
	}
});
