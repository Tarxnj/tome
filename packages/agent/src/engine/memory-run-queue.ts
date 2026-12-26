import type { MemoryRun } from "./memory-runs.ts";

type RunGroup<R> = { active: Set<R>; waiting: Set<R>; children: number };
type QueueHooks<R> = {
	related: (left: R, right: R) => boolean;
	changed: () => void;
	execute: (run: R) => Promise<void>;
	cancel: (run: R) => Promise<void>;
};

// A concurrency key can be held by one line of descent. Unrelated jobs wait in insertion order.
export class MemoryRunQueue<R extends MemoryRun> {
	readonly #groups = new Map<string, RunGroup<R>>();
	readonly #hooks: QueueHooks<R>;

	constructor(hooks: QueueHooks<R>) {
		this.#hooks = hooks;
	}

	#available(group: RunGroup<R>, run: R): boolean {
		if (!group.children) return group.active.size === 0;
		for (const other of group.active) if (!this.#hooks.related(run, other)) return false;
		return true;
	}

	enqueue(run: R): void {
		const key = run.concurrencyKey;
		if (key !== undefined && !run.controller.signal.aborted) {
			let group = this.#groups.get(key);
			if (!group) {
				group = { active: new Set(), waiting: new Set(), children: 0 };
				this.#groups.set(key, group);
			}
			if (run.parentRunId !== undefined) group.children++;
			if (!this.#available(group, run)) {
				run.queued = true;
				group.waiting.add(run);
				this.#hooks.changed();
				return;
			}
			group.active.add(run);
		}
		this.#launch(run);
	}

	#launch(run: R) {
		run.queued = false;
		this.#hooks.changed();
		queueMicrotask(() => {
			if (run.outcome || run.candidateOutcome) return;
			if (run.controller.signal.aborted) void this.#hooks.cancel(run);
			else void this.#hooks.execute(run);
		});
	}

	release(run: R): void {
		const key = run.concurrencyKey;
		if (key === undefined) return;
		const group = this.#groups.get(key);
		if (!group) return;
		const released = group.active.delete(run);
		if (!released && !group.waiting.delete(run)) return;
		if (run.parentRunId !== undefined) group.children--;
		if (released) {
			for (const next of group.waiting) {
				if (!next.queued || next.controller.signal.aborted || !this.#available(group, next)) continue;
				group.waiting.delete(next);
				group.active.add(next);
				this.#launch(next);
				// Without children the remaining jobs all conflict with the one we just launched.
				if (!group.children) break;
			}
		}
		if (!group.active.size && !group.waiting.size) this.#groups.delete(key);
	}

	clear(): void {
		this.#groups.clear();
	}
}
