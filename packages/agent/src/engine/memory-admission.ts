import { WorkflowSignals } from "./signal-queue.ts";
import type { MemoryRun } from "./memory-runs.ts";
import {
	prepareMemoryStart,
	drainsOwnedChildren,
	type RunOutcome,
	snapshotRunOptions,
	selectWorkflowVersion,
	type ChildRunOptions,
	type RunTerminalParticipant,
	type StartRunOptions,
	type WorkflowDefinition,
} from "@tome/core/engine";

type ClosePolicy = "cancel" | "abandon";
export type MemoryParent =
	{ kind: "conversation"; id: string } | { kind: "child"; id: string; signal: AbortSignal; policy: ClosePolicy };

export function createMemoryRun(
	options: StartRunOptions,
	definition: WorkflowDefinition,
	parent?: MemoryRun,
	parentClosePolicy?: ClosePolicy,
): MemoryRun {
	const done = Promise.withResolvers<RunOutcome>();
	// Closing an engine can reject a terminal participant before a caller starts waiting.
	void done.promise.catch(() => {});
	return {
		runId: options.runId,
		definition,
		input: options.input,
		...(parent && { parentRunId: parent.runId }),
		...(parentClosePolicy && { parentClosePolicy }),
		...(options.concurrencyKey === undefined ? {} : { concurrencyKey: options.concurrencyKey }),
		...(options.trace && { trace: options.trace }),
		supervision: drainsOwnedChildren(definition.supervision, parent?.supervision),
		controller: new AbortController(),
		done,
		signals: new WorkflowSignals(),
		ownedChildren: new Set(),
		blocked: new Map(),
		pendingReaders: 0,
		queued: false,
	};
}

export function attachOwnedRun(parent: MemoryRun, run: MemoryRun, signal = parent.controller.signal) {
	parent.ownedChildren.add(run.runId);
	if (
		signal.aborted ||
		(parent.candidateOutcome && (!parent.supervision || parent.candidateOutcome.status !== "completed"))
	) {
		run.cancelReason = parent.cancelReason ?? "Owner run ended";
		run.controller.abort(new Error(run.cancelReason));
	}
}

type MemoryAdmission<R extends MemoryRun> = {
	runs: Map<string, R>;
	starting: Map<string, Promise<void>>;
	participants: readonly RunTerminalParticipant[];
	workflows: ReadonlyMap<string, ReadonlyMap<number, WorkflowDefinition>>;
	closed(): boolean;
	create(options: StartRunOptions, definition: WorkflowDefinition, parent?: R, policy?: ClosePolicy): R;
	enqueue(run: R): void;
};

export function requireWorkflow(
	versions: ReadonlyMap<number, WorkflowDefinition> | undefined,
	request: StartRunOptions,
) {
	const definition = selectWorkflowVersion(versions, request.version);
	if (!definition) {
		const suffix = request.version === undefined ? "" : ` v${request.version}`;
		throw new Error(`Unknown workflow: ${request.workflow}${suffix}`);
	}
	return definition;
}

export async function startMemoryRun<R extends MemoryRun>(
	host: MemoryAdmission<R>,
	request: ChildRunOptions,
	link?: MemoryParent,
) {
	const { runs, starting, participants } = host;
	if (host.closed()) throw new Error("Engine is closed");
	const options = snapshotRunOptions(request);
	const { runId } = options;
	const existing = { runId, created: false } as const;
	if (runs.has(runId)) return existing;
	// Resolve the owner once. A finished ID may be evicted and reused during admission.
	const owner = link && runs.get(link.id);
	while (starting.has(runId)) {
		await starting.get(runId);
		if (host.closed()) throw new Error("Engine is closed");
		if (runs.has(runId)) return existing;
	}
	const definition = requireWorkflow(host.workflows.get(options.workflow), options);
	function getParent() {
		if (!link) return;
		const parent = owner;
		if (link.kind === "conversation") return parent?.outcome ? undefined : parent;
		if (!parent || parent.outcome || parent.candidateOutcome) throw new Error(`Parent run ${link.id} is closing`);
		return parent;
	}
	let parent = getParent();
	const gate = Promise.withResolvers<void>();
	starting.set(runId, gate.promise);
	try {
		const transition = { runId, workflow: options.workflow };
		for (;;) {
			const apply = await prepareMemoryStart(
				participants,
				parent ? { ...transition, parentRunId: parent.runId } : transition,
			);
			if (runs.has(runId)) return existing;
			if (host.closed()) throw new Error("Engine is closed");
			// A conversation can outlive its owner. Discard changes staged against a finished owner.
			if (parent && !getParent()) {
				parent = undefined;
				continue;
			}
			const policy = link?.kind === "child" ? link.policy : "cancel";
			const run = host.create(options, definition, parent, parent && policy);
			apply();
			runs.set(runId, run);
			if (policy === "cancel" && parent)
				attachOwnedRun(parent, run, link?.kind === "child" ? link.signal : undefined);
			host.enqueue(run);
			return { runId, created: true } as const;
		}
	} finally {
		starting.delete(runId);
		gate.resolve();
	}
}

// Only admission attaches a child. Joining a finished run must never put it back in the drain set.
export async function startMemoryChild(
	runs: ReadonlyMap<string, MemoryRun>,
	parent: MemoryRun,
	options: ChildRunOptions,
	signal: AbortSignal,
	isAncestor: (runId: string) => boolean,
	start: (request: ChildRunOptions, link: MemoryParent) => Promise<unknown>,
) {
	const { runId, parentClosePolicy: policy = "cancel", trace = parent.trace, ...request } = options;
	if (isAncestor(runId)) throw new Error("A run cannot start itself or an ancestor as its child");
	function checkOwnership() {
		const child = runs.get(runId);
		if (
			child &&
			(parent.supervision || child.supervision) &&
			(child.parentRunId !== parent.runId || child.parentClosePolicy !== policy)
		)
			throw new Error(`Run ${runId} already has different ownership`);
	}
	checkOwnership();
	await start(
		{ ...request, runId, parentClosePolicy: policy, ...(trace === undefined ? {} : { trace }) },
		{ kind: "child", id: parent.runId, signal, policy },
	);
	// Another start can win while the participant hooks run.
	checkOwnership();
	return runId;
}
