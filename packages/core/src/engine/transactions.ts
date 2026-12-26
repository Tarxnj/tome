import { notifyObserver } from "@tome/spine/observer";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import type { DurableEngine, EngineJsonValue, StartRunOptions } from "./durable-engine.ts";

export type PostgresValue = null | boolean | number | bigint | string | Uint8Array;

export type PostgresQueryResult<T extends object = Record<string, unknown>> = {
	readonly rows: readonly T[];
	readonly rowCount?: number | null;
};

export interface PostgresExecutor {
	query<T extends object = Record<string, unknown>>(
		sql: string,
		params?: readonly PostgresValue[],
	): Promise<PostgresQueryResult<T>>;
	exec(sql: string): Promise<void>;
}

/** An opaque token valid only inside its owning application transaction callback. */
export type ApplicationTransactionScope = { readonly kind: "sqlite" | "memory" | "postgres" };

/** Optional native capability; ordinary engines need only implement DurableEngine. */
export interface TransactionalDurableEngine extends DurableEngine {
	startRunInTransaction<I extends EngineJsonValue>(
		transaction: { readonly scope: ApplicationTransactionScope },
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }>;
}

type ScopeBackend =
	| { readonly kind: "postgres"; readonly owner: object; readonly sql: PostgresExecutor }
	| { readonly kind: "sqlite"; readonly owner: object; readonly sql: SqliteExecutor }
	| { readonly kind: "memory"; readonly owner: object };

type ScopeHooks = {
	assertActive(): void;
	validate(check: () => void): void;
	stage(apply: () => void): void;
	afterCommit(effect: () => void): void;
	onRollback(effect: () => void): void;
	fail(error: unknown): void;
};

type ActiveScope = ScopeBackend & ScopeHooks;
// A retained token identifies an expired scope without keeping its store or staged writes alive.
const scopes = new WeakMap<ApplicationTransactionScope, ActiveScope | null>();

function expired() {
	return new Error("Application transaction is no longer active");
}

/** Store adapter plumbing. Commit effects run only after the owning storage commit succeeds. */
export function createApplicationTransactionScope(backend: ScopeBackend): {
	readonly scope: ApplicationTransactionScope;
	validate(): void;
	apply(): void;
	commit(): void;
	rollback(): void;
} {
	let active = true;
	let failed = false;
	let failure: unknown;
	const checks: Array<() => void> = [];
	const writes: Array<() => void> = [];
	const effects: Array<() => void> = [];
	const undo: Array<() => void> = [];
	const assertActive = () => {
		if (!active) throw expired();
	};
	const scope = Object.freeze({ kind: backend.kind });
	const finish = (callbacks: Array<() => void>) => {
		active = false;
		scopes.set(scope, null);
		for (const effect of callbacks) notifyObserver(effect);
		checks.length = writes.length = effects.length = undo.length = 0;
		failure = undefined;
	};
	scopes.set(scope, {
		...backend,
		assertActive,
		validate(check) {
			assertActive();
			checks.push(check);
		},
		stage(apply) {
			assertActive();
			writes.push(apply);
		},
		afterCommit(effect) {
			assertActive();
			effects.push(effect);
		},
		onRollback(effect) {
			assertActive();
			undo.push(effect);
		},
		fail(error) {
			assertActive();
			if (failed) return;
			failed = true;
			failure = error;
		},
	});
	return {
		scope,
		validate() {
			assertActive();
			if (failed) throw failure;
			for (const check of checks) {
				check();
				if (failed) throw failure;
			}
		},
		apply() {
			assertActive();
			if (failed) throw failure;
			for (const write of writes) {
				write();
				if (failed) throw failure;
			}
		},
		commit() {
			assertActive();
			if (failed) throw failure;
			finish(effects);
		},
		rollback() {
			if (!active) return;
			finish(undo.reverse());
		},
	};
}

/** Reject copied, foreign and expired transaction tokens before an adapter performs any work. */
export function useApplicationTransactionScope(scope: ApplicationTransactionScope): ActiveScope {
	const active = scopes.get(scope);
	if (active === undefined) throw new Error("Unrecognized application transaction scope");
	if (active === null) throw expired();
	return active;
}
