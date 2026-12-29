import type { Static } from "typebox";
import type { SqliteDatabase, SqliteExecutor } from "../sqlite/database.ts";
import {
	grantSet,
	permits,
	validatePermissions,
	memberPermission,
	projectView,
	type ObjectRules,
} from "./permissions.ts";
import {
	checked,
	getMember,
	type ObjectMember,
	type MethodName,
	type MethodInput,
	type MethodResult,
	type ObjectContract,
} from "./contract.ts";
import {
	activation,
	readObjectMember,
	type ObjectReaders,
	parseCall,
	ObjectUnavailable,
	type ObjectContext,
	type ObjectService,
} from "./service.ts";
import { checkedValue } from "./values.ts";

export interface SqliteObjectHandlers<C extends ObjectContract, Principal, Scope> {
	/** Resolve a current grant in the same transaction as the read or method. Throw to deny. */
	authorize(
		sql: SqliteExecutor,
		access: ObjectContext<C, Principal> & { action: "read" | MethodName<C>; member?: ObjectMember },
	): Promise<Scope>;
	/** Derive permissions from the authorized transaction scope. */
	permissions?: Omit<ObjectRules<C>, "events"> & { grants(scope: Scope): ReadonlySet<string> | readonly string[] };
	members?(sql: SqliteExecutor, scope: Scope): ObjectReaders<C>;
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
	const rules = handlers.permissions;
	validatePermissions(contract, rules);
	const grants = (scope: Scope) => grantSet(rules?.grants(scope) ?? []);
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
		async canMember(principal, raw, selector, signal) {
			const key = checked<C["key"]>(contract.key, raw);
			const { member } = getMember(contract, selector);
			if (!handlers.members || member.kind === "event") return false;
			return read(async (sql) => {
				const scope = await handlers.authorize(sql, { principal, key, signal, action: "read", member });
				signal.throwIfAborted();
				return permits(memberPermission(rules, member), grants(scope));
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
							const value = await handlers.read(sql, scope, signal);
							return checked(contract.view, projectView(rules, value, grants(scope)));
						}),
					async readMember(selector, signal) {
						const { member, value } = getMember(contract, selector);
						return read(async (sql) => {
							const scope = await handlers.authorize(sql, { principal, key, signal, action: "read", member });
							signal.throwIfAborted();
							if (
								!handlers.members ||
								member.kind === "event" ||
								!permits(memberPermission(rules, member), grants(scope))
							)
								throw new ObjectUnavailable();
							if (revoke && !stop) stop = handlers.subscribe?.(key, refresh, scope);
							return checked(value, await readObjectMember(handlers.members(sql, scope), member, signal));
						});
					},
					async change(value, signal) {
						const { method, arg, spec } = parseCall(contract, value);
						const write = handlers.methods[method];
						if (!Object.hasOwn(handlers.methods, method) || !write) throw new ObjectUnavailable();
						return db.transaction(async (sql) => {
							const scope = await handlers.authorize(sql, { principal, key, signal, action: method });
							signal.throwIfAborted();
							if (!permits(rules?.methods?.[method], grants(scope))) throw new ObjectUnavailable();
							const result = checkedValue(spec.result, await write(sql, scope, arg, signal));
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
