import type { Static, TSchema } from "typebox";
import type { createClient } from "../client/index.ts";
import type { SqliteDatabase, SqliteExecutor } from "../sqlite/database.ts";
import { copyJson } from "../json.ts";
import { readSchema } from "./schema.ts";

/** One authorized view and the operations that can change it. */
export interface ResourceContract {
	readonly view: TSchema;
	readonly change: TSchema;
	readonly result: TSchema;
}

export interface Resource<C extends ResourceContract> {
	read(): Promise<Static<C["view"]>>;
	change(input: Static<C["change"]>): Promise<Static<C["result"]>>;
}

export class InvalidChange extends Error {}

function validate<S extends TSchema>(schema: S, input: unknown) {
	try {
		return checked(schema, input);
	} catch (error) {
		throw new InvalidChange(error instanceof Error ? error.message : "Invalid change.");
	}
}

function checked<S extends TSchema>(schema: S, input: unknown): Static<S> {
	return readSchema(schema, copyJson(input, { omitUndefinedProperties: true }));
}

export interface ResourceHandlers<C extends ResourceContract, Scope> {
	/** Resolve the current caller and grant in the same transaction as the operation. Throw to deny. */
	authorize(sql: SqliteExecutor, action: "read" | "change"): Promise<Scope>;
	read(sql: SqliteExecutor, scope: Scope): Promise<Static<C["view"]>>;
	change(sql: SqliteExecutor, scope: Scope, input: Static<C["change"]>): Promise<Static<C["result"]>>;
}

/** Bind a caller on the host. A failed change or invalid result rolls the transaction back. */
export function sqliteResource<C extends ResourceContract, Scope>(
	contract: C,
	db: SqliteDatabase,
	handlers: ResourceHandlers<C, Scope>,
): Resource<C> {
	const read = db.readTransaction?.bind(db) ?? db.transaction.bind(db);
	return {
		read: () =>
			read(async (sql) => {
				const scope = await handlers.authorize(sql, "read");
				return checked<C["view"]>(contract.view, await handlers.read(sql, scope));
			}),
		async change(input) {
			const change = validate<C["change"]>(contract.change, input);
			return db.transaction(async (sql) => {
				const scope = await handlers.authorize(sql, "change");
				return checked<C["result"]>(contract.result, await handlers.change(sql, scope, change));
			});
		},
	};
}

/** Use the same interface over an application's authenticated JSON client. Never retry a change. */
export function remoteResource<C extends ResourceContract>(
	contract: C,
	client: Pick<ReturnType<typeof createClient>, "requestJson">,
	path: string,
): Resource<C> {
	return {
		async read() {
			return checked<C["view"]>(contract.view, await client.requestJson(path));
		},
		async change(input) {
			const body = JSON.stringify(validate<C["change"]>(contract.change, input));
			return checked<C["result"]>(contract.result, await client.requestJson(path, { method: "POST", body }));
		},
	};
}
