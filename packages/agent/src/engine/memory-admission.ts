import type { MemoryRun } from "./memory-runs.ts";
import {
	prepareMemoryStart,
	selectWorkflowVersion,
	type ChildRunOptions,
	type RunTerminalParticipant,
	type StartRunOptions,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { copyJson } from "@tome/core/json";

type ClosePolicy = "cancel" | "abandon";
type MemoryAdmission<R extends MemoryRun> = {
	runs: Map<string, R>;
	starting: Map<string, Promise<void>>;
	participants: readonly RunTerminalParticipant[];
	workflows: ReadonlyMap<string, ReadonlyMap<number, WorkflowDefinition>>;
	closed(): boolean;
	create(options: StartRunOptions, definition: WorkflowDefinition, parent?: R, policy?: ClosePolicy): R;
	enqueue(run: R): void;
};

export function snapshotStart(request: StartRunOptions): StartRunOptions {
	return {
		...request,
		input: copyJson(request.input, { omitUndefinedProperties: true }),
		...(request.trace && { trace: { ...request.trace } }),
	};
}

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
	request: StartRunOptions,
	parentId?: string,
	policy?: ClosePolicy,
	conversationOwner = false,
) {
	const { runs, starting, participants } = host;
	const { runId } = request;
	const existing = { runId, created: false } as const;
	if (host.closed()) throw new Error("Engine is closed");
	if (runs.has(runId)) return existing;
	// The caller may reuse its request as soon as startRun returns a promise.
	const options = snapshotStart(request);
	while (starting.has(runId)) {
		await starting.get(runId);
		if (host.closed()) throw new Error("Engine is closed");
		if (runs.has(runId)) return existing;
	}
	const definition = requireWorkflow(host.workflows.get(options.workflow), options);
	function getParent() {
		if (parentId === undefined) return;
		const parent = runs.get(parentId);
		if (conversationOwner) return parent?.outcome ? undefined : parent;
		if (!parent || parent.outcome || parent.candidateOutcome) throw new Error(`Parent run ${parentId} is closing`);
		return parent;
	}
	let parent = getParent();
	const gate = Promise.withResolvers<void>();
	starting.set(runId, gate.promise);
	try {
		const transition = { runId, workflow: options.workflow };
		let apply = await prepareMemoryStart(
			participants,
			parent ? { ...transition, parentRunId: parent.runId } : transition,
		);
		if (runs.has(runId)) return existing;
		if (host.closed()) throw new Error("Engine is closed");
		// A conversation can outlive its owner. Discard changes staged against a finished owner.
		if (parent && !getParent()) {
			parent = undefined;
			apply = await prepareMemoryStart(participants, transition);
			if (runs.has(runId)) return existing;
			if (host.closed()) throw new Error("Engine is closed");
		}
		const run = host.create(options, definition, parent, parent && policy);
		apply();
		runs.set(runId, run);
		if (policy === "cancel") parent?.ownedChildren.add(runId);
		if (
			conversationOwner &&
			parent &&
			(parent.controller.signal.aborted ||
				(parent.candidateOutcome && parent.candidateOutcome.status !== "completed"))
		) {
			run.cancelReason = parent.cancelReason ?? "Owner run ended";
			run.controller.abort(new Error(run.cancelReason));
		}
		host.enqueue(run);
		return { runId, created: true } as const;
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
	start: (request: StartRunOptions, parentId: string, policy: ClosePolicy) => Promise<unknown>,
) {
	const { runId, parentClosePolicy: policy = "cancel", trace = parent.trace, ...request } = options;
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
	await start({ ...request, runId, ...(trace === undefined ? {} : { trace }) }, parent.runId, policy);
	// Another start can win while the participant hooks run.
	checkOwnership();
}
