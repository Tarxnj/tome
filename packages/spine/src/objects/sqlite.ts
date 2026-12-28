import type { Static } from "typebox";
import type { SqliteDatabase, SqliteExecutor } from "../sqlite/database.ts";
import { checked, type MethodName, type MethodInput, type MethodResult, type ObjectContract } from "./contract.ts";
import { activation, parseCall, ObjectUnavailable, type ObjectContext, type ObjectService } from "./service.ts";

export interface SqliteObjectHandlers<C extends ObjectContract, Principal, Scope> {
	/** Resolve a current grant in the same transaction as the read or method. Throw to deny. */
	authorize(
		sql: SqliteExecutor,
		access: ObjectContext<C, Principal> & { action: "read" | MethodName<C> },
	): Promise<Scope>;
	read(sql: SqliteExecutor, scope: Scope, signal: AbortSignal): Promise<Static<C["view"]>>;
	methods: {
		[M in MethodName<C>]: (
			sql: SqliteExecutor,
			scope: Scope,
			input: MethodInput<C, M>,
			signal: AbortSignal,
		) => Promise<MethodResult<C, M>>;
	};
	/** Optional events for writes made elsewhere. Return a cleanup function. */
	subscribe?(key: Static<C["key"]>, refresh: () => void, scope: Scope): () => void;
}

/** Validate the result before committing a method. Use the supplied executor for every participating write. */
export function sqliteObject<C extends ObjectContract, Principal, Scope>(
	contract: C,
	db: SqliteDatabase,
	handlers: SqliteObjectHandlers<C, Principal, Scope>,
): ObjectService<Principal, C> {
	const read = db.readTransaction?.bind(db) ?? db.transaction.bind(db);
	return {
		contract,
		canRead(principal, raw, signal) {
			const key = checked<C["key"]>(contract.key, raw);
			return read(async (sql) => {
				signal.throwIfAborted();
				await handlers.authorize(sql, { principal, key, signal, action: "read" });
				return true;
			});
		},
		bind(principal, raw, refresh, revoke) {
			const key = checked<C["key"]>(contract.key, raw);
			return activation(() => {
				let stop = revoke && !handlers.subscribe ? db.observeCommits?.(refresh, revoke) : undefined;
				return {
					read: (signal) =>
						read(async (sql) => {
							const scope = await handlers.authorize(sql, { principal, key, signal, action: "read" });
							signal.throwIfAborted();
							if (revoke && !stop) stop = handlers.subscribe?.(key, refresh, scope);
							return checked(contract.view, await handlers.read(sql, scope, signal));
						}),
					async change(value, signal) {
						const { method, arg, spec } = parseCall(contract, value);
						const write = handlers.methods[method];
						if (!Object.hasOwn(handlers.methods, method) || !write) throw new ObjectUnavailable();
						return db.transaction(async (sql) => {
							const scope = await handlers.authorize(sql, { principal, key, signal, action: method });
							signal.throwIfAborted();
							const result = checked(spec.result, await write(sql, scope, arg, signal));
							signal.throwIfAborted();
							return result;
						});
					},
					close() {
						stop?.();
					},
				};
			});
		},
	};
}
