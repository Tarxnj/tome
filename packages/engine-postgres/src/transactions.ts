import {
	createApplicationTransactionScope,
	useApplicationTransactionScope,
	type ApplicationTransactionScope,
} from "@tome/core/engine";
import type { PostgresDatabase, PostgresExecutor } from "./database.ts";

export async function postgresTransaction<T>(
	db: PostgresDatabase,
	operation: (scope: ApplicationTransactionScope, tx: PostgresExecutor) => Promise<T>,
	onDriverFailure?: (error: unknown) => never,
): Promise<T> {
	let control: ReturnType<typeof createApplicationTransactionScope> | undefined;
	let callbackFailure: { error: unknown } | undefined;
	try {
		const result = await db.transaction(async (tx) => {
			control?.rollback();
			callbackFailure = undefined;
			control = createApplicationTransactionScope({ kind: "postgres", owner: db, sql: tx });
			try {
				const value = await operation(control.scope, tx);
				control.validate();
				control.apply();
				return value;
			} catch (error) {
				callbackFailure = { error };
				throw error;
			}
		});
		control?.commit();
		return result;
	} catch (error) {
		control?.rollback();
		if (!callbackFailure || !Object.is(error, callbackFailure.error)) onDriverFailure?.(error);
		throw error;
	}
}

export function boundDatabase(token: ApplicationTransactionScope, db: PostgresDatabase): PostgresDatabase {
	const scope = useApplicationTransactionScope(token);
	if (scope.kind !== "postgres" || scope.owner !== db)
		throw new Error("Transaction requires the same PostgreSQL adapter");
	const tx = scope.sql;
	async function guard<T>(fn: () => Promise<T>): Promise<T> {
		scope.assertActive();
		try {
			return await fn();
		} catch (error) {
			scope.fail(error);
			throw error;
		}
	}
	const bound: PostgresDatabase = {
		query: (sql, params) => guard(() => tx.query(sql, params)),
		exec: (sql) => guard(() => tx.exec(sql)),
		transaction: (fn) => guard(() => fn(bound)),
		async close() {
			throw new Error("Cannot close a transaction view");
		},
	};
	return bound;
}
