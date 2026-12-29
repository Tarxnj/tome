import {
	withSqliteBindings,
	sqliteBlobCopies,
	type SqliteDatabase,
	type SqliteExecutor,
	type SqliteValue,
} from "./database.ts";
import { OperationQueue } from "./operation-queue.ts";

type SqlBinding = ArrayBuffer | string | number | null;
type SqlRow = Record<string, SqlBinding>;
export type DurableObjectSqliteStorage = {
	readonly sql: {
		exec(
			query: string,
			...bindings: SqlBinding[]
		): {
			next():
				| { readonly done?: false; readonly value: SqlRow }
				| { readonly done: true; readonly value?: undefined };
			toArray(): SqlRow[];
		};
	};
	transaction<T>(closure: () => Promise<T>): Promise<T>;
	setAlarm?(scheduledTime: number | Date): Promise<void>;
	deleteAlarm?(): Promise<void>;
	getAlarm?(): Promise<number | null>;
};

export function createDurableObjectAlarmScheduler(
	storage: Pick<DurableObjectSqliteStorage, "setAlarm" | "deleteAlarm">,
): (wake: { readonly active: boolean; readonly at?: number }) => Promise<void> {
	return async (wake) => {
		if (wake.at !== undefined) {
			if (typeof storage.setAlarm !== "function") {
				throw new Error("Durable Object storage does not provide setAlarm()");
			}
			await storage.setAlarm(wake.at);
			return;
		}
		if (typeof storage.deleteAlarm === "function") {
			await storage.deleteAlarm();
		}
	};
}

const storageTransactionQueues = new WeakMap<DurableObjectSqliteStorage, OperationQueue>();

function parameter(value: SqliteValue): SqlBinding {
	if (value instanceof Uint8Array) return value.slice().buffer;
	if (typeof value !== "bigint") return value;
	if (value < BigInt(Number.MIN_SAFE_INTEGER) || value > BigInt(Number.MAX_SAFE_INTEGER)) {
		throw new RangeError(`Durable Object SQL cannot bind ${value} without losing precision`);
	}
	return Number(value);
}

const parameters = (values: readonly SqliteValue[]): SqlBinding[] => values.map(parameter);

function decode<T extends object>(row: SqlRow): T {
	const columns: Record<string, unknown> = row;
	for (const key in columns) {
		const value = columns[key];
		if (value instanceof ArrayBuffer) columns[key] = new Uint8Array(value);
	}
	return row as T;
}

abstract class DurableObjectExecutor implements SqliteExecutor {
	protected readonly storage: DurableObjectSqliteStorage;

	constructor(storage: DurableObjectSqliteStorage) {
		this.storage = storage;
	}
	async exec(sql: string): Promise<void> {
		this.check();
		this.storage.sql.exec(sql);
	}
	async run(sql: string, ...params: SqliteValue[]): Promise<void> {
		this.check();
		this.storage.sql.exec(sql, ...parameters(params));
	}
	async runCounted(sql: string, ...params: SqliteValue[]): Promise<number> {
		this.check();
		this.storage.sql.exec(sql, ...parameters(params));
		const count = this.storage.sql.exec("SELECT changes() AS count").next();
		return count.done ? 0 : Number(count.value.count);
	}
	async get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined> {
		this.check();
		const next = this.storage.sql.exec(sql, ...parameters(params)).next();
		return next.done ? undefined : decode<T>(next.value);
	}
	async all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]> {
		this.check();
		return this.storage.sql
			.exec(sql, ...parameters(params))
			.toArray()
			.map((row) => decode<T>(row));
	}
	protected abstract check(): void;
}

class TransactionCommands extends DurableObjectExecutor {
	active = true;
	protected override check(): void {
		if (!this.active) throw new Error("SQLite transaction handle is no longer active");
	}
}

export class DurableObjectSqliteDatabase extends DurableObjectExecutor implements SqliteDatabase {
	readonly persistent = true;
	readonly #queue: OperationQueue;
	#closed = false;

	constructor(storage: DurableObjectSqliteStorage) {
		super(storage);
		// Buffer.slice() exposes the full backing store under this adapter's binding contract.
		sqliteBlobCopies.set(this, (bytes) => {
			const view = bytes.slice();
			return view.buffer === bytes.buffer ? new Uint8Array(view.buffer.slice(0)) : view;
		});
		let queue = storageTransactionQueues.get(storage);
		if (queue === undefined) {
			queue = new OperationQueue();
			storageTransactionQueues.set(storage, queue);
		}
		this.#queue = queue;
	}
	protected override check(): void {
		if (this.#closed) throw new Error("SQLite database is closed");
	}
	override exec(sql: string): Promise<void> {
		return this.#queue.run(() => super.exec(sql));
	}
	override run(sql: string, ...params: SqliteValue[]): Promise<void> {
		return withSqliteBindings(params, (args) => this.#queue.run(() => super.run(sql, ...args)), this);
	}
	override runCounted(sql: string, ...params: SqliteValue[]): Promise<number> {
		return withSqliteBindings(params, (args) => this.#queue.run(() => super.runCounted(sql, ...args)), this);
	}
	override get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined> {
		return withSqliteBindings(params, (args) => this.#queue.run(() => super.get<T>(sql, ...args)), this);
	}
	override all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]> {
		return withSqliteBindings(params, (args) => this.#queue.run(() => super.all<T>(sql, ...args)), this);
	}

	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T> {
		return this.#queue.hold(() => {
			this.check();
			return this.storage.transaction(async () => {
				const handle = new TransactionCommands(this.storage);
				try {
					return await callback(handle);
				} finally {
					handle.active = false;
				}
			});
		});
	}

	close(): Promise<void> {
		return this.#queue.run(() => {
			this.#closed = true;
		});
	}
}
