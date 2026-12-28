import { closeOnce, notifyObserver } from "@tome/spine/observer";
import { scheduleDeadline } from "@tome/spine/platform";
import type { PostgresExecutor, PostgresValue } from "@tome/core/engine";
export type { PostgresExecutor, PostgresQueryResult, PostgresValue } from "@tome/core/engine";

export interface PostgresDatabase extends PostgresExecutor {
	/** Whether the backing PostgreSQL database survives process restarts. */
	readonly persistent?: boolean;
	transaction<T>(callback: (tx: PostgresExecutor) => Promise<T>): Promise<T>;
	/** Subscribe to a PostgreSQL LISTEN channel when supported by the underlying driver. */
	listen?(channel: string, onNotification: (payload: string) => void): Promise<() => Promise<void>>;
	/** Send a PostgreSQL NOTIFY wakeup on `channel`. */
	notify?(channel: string, payload?: string): Promise<void>;
	close(): Promise<void>;
}

/** Structural type matching `pg.PoolClient` (node-postgres, Neon serverless, etc.). */
export type PgLikeClient = {
	query<T extends object = Record<string, unknown>>(
		sql: string,
		params?: readonly unknown[],
	): Promise<{ readonly rows: readonly T[]; readonly rowCount?: number | null }>;
	release?(err?: unknown): void;
	on?(event: string, listener: (...args: unknown[]) => void): void;
	off?(event: string, listener: (...args: unknown[]) => void): void;
	removeListener?(event: string, listener: (...args: unknown[]) => void): void;
};

/** Structural type matching `pg.Pool` (node-postgres, Neon serverless, etc.). */
export type PgLikePool = {
	query<T extends object = Record<string, unknown>>(
		sql: string,
		params?: readonly unknown[],
	): Promise<{ readonly rows: readonly T[]; readonly rowCount?: number | null }>;
	connect(): Promise<PgLikeClient>;
	end?(): Promise<void>;
};

/** Structural type matching `@electric-sql/pglite` `PGlite`. */
export type PgliteLike = {
	query<T extends object = Record<string, unknown>>(
		sql: string,
		params?: readonly unknown[],
	): Promise<{ readonly rows: readonly T[]; readonly affectedRows?: number }>;
	exec(sql: string): Promise<unknown>;
	transaction<T>(
		callback: (tx: {
			query<R extends object = Record<string, unknown>>(
				sql: string,
				params?: readonly unknown[],
			): Promise<{ readonly rows: readonly R[]; readonly affectedRows?: number }>;
			exec(sql: string): Promise<unknown>;
		}) => Promise<T>,
	): Promise<T>;
	listen?(channel: string, callback: (payload: string) => void): Promise<() => Promise<void>>;
	unlisten?(channel: string, callback: (payload: string) => void): Promise<void>;
	close?(): Promise<void>;
};

/** Structural type matching `postgres` (`postgres.js`) tagged SQL client. */
export type PostgresJsLike = {
	unsafe<T extends object = Record<string, unknown>>(
		sql: string,
		params?: readonly unknown[],
	): Promise<readonly T[] & { readonly count?: number }>;
	begin<T>(
		callback: (tx: {
			unsafe<R extends object = Record<string, unknown>>(
				sql: string,
				params?: readonly unknown[],
			): Promise<readonly R[] & { readonly count?: number }>;
		}) => Promise<T>,
	): Promise<T>;
	listen?(channel: string, onNotify: (payload: string) => void): Promise<{ unlisten(): Promise<void> }>;
	end?(): Promise<void>;
};

export type PostgresMigration = {
	readonly version: number;
	readonly statements: readonly string[];
};

const VALID_IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function validatePostgresSchemaPrefix(prefix: string): string {
	if (!VALID_IDENTIFIER.test(prefix) || prefix.length > 40) {
		throw new RangeError(`Invalid PostgreSQL table prefix "${prefix}"`);
	}
	return prefix;
}

export function validatePostgresChannel(channel: string): string {
	if (!VALID_IDENTIFIER.test(channel) || channel.length > 60) {
		throw new RangeError(`Invalid PostgreSQL LISTEN/NOTIFY channel "${channel}"`);
	}
	return channel;
}

/** A trigger may suppress a row without raising an SQL error. Require a receipt even on drivers without rowCount. */
export async function writeOne(
	tx: PostgresExecutor,
	subject: string,
	statement: string,
	params: readonly PostgresValue[],
): Promise<void> {
	const { rows } = await tx.query(`${statement} RETURNING 1`, params);
	if (rows.length !== 1) throw new Error(`PostgreSQL did not save exactly one ${subject}`);
}

export function toNumber(value: unknown): number {
	if (typeof value === "number") return value;
	if (typeof value === "bigint") return Number(value);
	if (typeof value === "string") return Number(value);
	throw new TypeError(`Expected numeric PostgreSQL value, got ${typeof value}`);
}

export function toNullableNumber(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	return toNumber(value);
}

export function stableLockKey(name: string): number {
	let hash = 2166136261;
	for (let i = 0; i < name.length; i++) {
		hash ^= name.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return hash | 0;
}

export async function applyPostgresMigrations(
	db: PostgresDatabase,
	schemaTable: string,
	migrations: readonly PostgresMigration[],
): Promise<number> {
	validatePostgresSchemaPrefix(schemaTable);
	const lockKey = stableLockKey(schemaTable.toLowerCase());
	// PostgreSQL stores schema versions as signed INTEGERs. A plan may intentionally skip a version.
	let supported = 0;
	const plan = Array.from(migrations, ({ version, statements }) => {
		if (!Number.isInteger(version) || version <= supported || version > 2 ** 31 - 1)
			throw new RangeError("PostgreSQL migration versions must be increasing positive 32-bit integers");
		supported = version;
		return { version, statements: [...statements] };
	});
	return db.transaction(async (tx) => {
		await tx.query("SELECT pg_advisory_xact_lock($1)", [lockKey]);
		await tx.exec(
			`CREATE TABLE IF NOT EXISTS ${schemaTable} (
				id INTEGER PRIMARY KEY CHECK (id = 1),
				version INTEGER NOT NULL
			)`,
		);
		const readVersion = async () => {
			const {
				rows: [row],
			} = await tx.query<{ version: number | string }>(`SELECT version FROM ${schemaTable} WHERE id = 1`);
			return row ? toNumber(row.version) : 0;
		};
		let current = await readVersion();
		if (!Number.isSafeInteger(current) || current < 0) throw new Error("Invalid PostgreSQL schema version");
		if (current > supported) {
			throw new Error(`PostgreSQL schema version ${current} is newer than supported version ${supported}`);
		}
		for (const migration of plan) {
			if (migration.version <= current) continue;
			for (const statement of migration.statements) {
				await tx.exec(statement);
			}
			await tx.query(
				`INSERT INTO ${schemaTable} (id, version) VALUES (1, $1)
				 ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version`,
				[migration.version],
			);
			current = await readVersion();
			if (current !== migration.version) throw new Error("PostgreSQL did not save the requested schema version");
		}
		return current;
	});
}

function pgExecutor(connection: Pick<PgLikeClient, "query">): PostgresExecutor {
	return {
		async query<T extends object>(sql: string, params?: readonly PostgresValue[]) {
			const result = await connection.query<T>(sql, params ? [...params] : undefined);
			return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
		},
		async exec(sql) {
			await connection.query(sql);
		},
	};
}

export function fromPgPool(
	pool: PgLikePool,
	options?: {
		readonly persistent?: boolean;
		readonly ownsPool?: boolean;
		readonly onListenerError?: (error: unknown) => void;
	},
): PostgresDatabase {
	const persistent = options?.persistent ?? true;
	const ownsPool = options?.ownsPool ?? false;
	return {
		persistent,
		...pgExecutor(pool),
		async transaction<T>(callback: (tx: PostgresExecutor) => Promise<T>): Promise<T> {
			const client = await pool.connect();
			let result: T;
			try {
				await client.query("BEGIN");
				result = await callback(pgExecutor(client));
				await client.query("COMMIT");
			} catch (error) {
				try {
					await client.query("ROLLBACK");
				} catch (rollback) {
					client.release?.(rollback);
					throw error;
				}
				client.release?.(error);
				throw error;
			}
			client.release?.();
			return result;
		},
		async listen(channel: string, onNotification: (payload: string) => void): Promise<() => Promise<void>> {
			const validChannel = validatePostgresChannel(channel);
			const deliver = (payload: string) => notifyObserver(() => onNotification(payload), options?.onListenerError);
			let closed = false;
			let stopClient: (() => Promise<void>) | undefined;
			let cancelReconnect: (() => void) | undefined;
			let reconnectAttempt = 0;
			let connecting: Promise<void> | undefined;

			const scheduleReconnect = () => {
				if (closed) return;
				const delayMs = Math.min(30_000, 100 * 2 ** Math.min(reconnectAttempt, 8));
				reconnectAttempt++;
				cancelReconnect = scheduleDeadline(
					Date.now() + delayMs,
					() => {
						connecting = attach(true).catch(scheduleReconnect);
					},
					{ ref: false },
				);
			};

			const attach = async (isReconnect: boolean): Promise<void> => {
				const client = await pool.connect();
				if (closed) {
					client.release?.();
					return;
				}
				let failure: unknown;
				let listening = false;
				const onNotify = (msg: unknown) => {
					if (
						closed ||
						failure ||
						typeof msg !== "object" ||
						!msg ||
						!("channel" in msg) ||
						msg.channel !== validChannel
					)
						return;
					if (!("payload" in msg) || msg.payload == null) deliver("");
					else if (typeof msg.payload === "string") deliver(msg.payload);
				};
				const detach = () => {
					const remove = client.off ?? client.removeListener;
					remove?.call(client, "notification", onNotify);
					remove?.call(client, "error", onDisconnect);
					remove?.call(client, "end", onDisconnect);
				};
				const onDisconnect = (error?: unknown) => {
					if (failure) return;
					failure = error || new Error("PostgreSQL LISTEN connection closed");
					if (!listening || closed) return;
					detach();
					stopClient = undefined;
					client.release?.(failure);
					scheduleReconnect();
				};
				client.on?.("notification", onNotify);
				client.on?.("error", onDisconnect);
				client.on?.("end", onDisconnect);
				try {
					await client.query(`LISTEN "${validChannel}"`);
					if (failure) throw failure;
				} catch (error) {
					detach();
					client.release?.(error);
					throw error;
				}
				listening = true;
				stopClient = async () => {
					try {
						await client.query(`UNLISTEN "${validChannel}"`);
					} catch (error) {
						failure = error;
					} finally {
						detach();
						client.release?.(failure);
					}
				};
				reconnectAttempt = 0;
				if (isReconnect && !closed) deliver("");
			};

			await attach(false);
			return closeOnce(async () => {
				closed = true;
				cancelReconnect?.();
				await connecting;
				await stopClient?.();
			});
		},
		async notify(channel: string, payload = ""): Promise<void> {
			const validChannel = validatePostgresChannel(channel);
			await pool.query("SELECT pg_notify($1, $2)", [validChannel, payload]);
		},
		async close(): Promise<void> {
			if (ownsPool) await pool.end?.();
		},
	};
}

function liteExecutor(client: Pick<PgliteLike, "query" | "exec">): PostgresExecutor {
	return {
		async query<T extends object>(sql: string, params?: readonly PostgresValue[]) {
			const result = await client.query<T>(sql, params ? [...params] : undefined);
			return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
		},
		async exec(sql) {
			await client.exec(sql);
		},
	};
}

export function fromPglite(
	pglite: PgliteLike,
	options?: { readonly persistent?: boolean; readonly ownsClient?: boolean },
): PostgresDatabase {
	const persistent = options?.persistent ?? false;
	const ownsClient = options?.ownsClient ?? false;
	const listen = pglite.listen?.bind(pglite);
	return {
		persistent,
		...liteExecutor(pglite),
		transaction: (run) => pglite.transaction((tx) => run(liteExecutor(tx))),
		...(listen
			? {
					listen: async (channel: string, onNotification: (payload: string) => void) => {
						const validChannel = validatePostgresChannel(channel);
						const unlisten = pglite.unlisten?.bind(pglite);
						if (!unlisten) return listen(validChannel, onNotification);
						// PGlite's returned disposer drops the identifier quotes on mixed-case names.
						const identifier = `"${validChannel}"`;
						await listen(identifier, onNotification);
						return () => unlisten(identifier, onNotification);
					},
				}
			: {}),
		async notify(channel: string, payload = ""): Promise<void> {
			const validChannel = validatePostgresChannel(channel);
			await pglite.query("SELECT pg_notify($1, $2)", [validChannel, payload]);
		},
		async close(): Promise<void> {
			if (ownsClient) await pglite.close?.();
		},
	};
}

function postgresExecutor(client: Pick<PostgresJsLike, "unsafe">): PostgresExecutor {
	return {
		async query<T extends object>(sql: string, params?: readonly PostgresValue[]) {
			const rows = await client.unsafe<T>(sql, params ? [...params] : undefined);
			return { rows, rowCount: rows.count ?? rows.length };
		},
		async exec(sql) {
			await client.unsafe(sql);
		},
	};
}

export function fromPostgresJs(
	sqlClient: PostgresJsLike,
	options?: { readonly persistent?: boolean; readonly ownsClient?: boolean },
): PostgresDatabase {
	const persistent = options?.persistent ?? true;
	const ownsClient = options?.ownsClient ?? false;
	const listen = sqlClient.listen?.bind(sqlClient);
	return {
		persistent,
		...postgresExecutor(sqlClient),
		transaction: (run) => sqlClient.begin((tx) => run(postgresExecutor(tx))),
		...(listen
			? {
					listen: async (channel: string, onNotification: (payload: string) => void) => {
						const sub = await listen(validatePostgresChannel(channel), onNotification);
						return () => sub.unlisten();
					},
				}
			: {}),
		async notify(channel: string, payload = ""): Promise<void> {
			const validChannel = validatePostgresChannel(channel);
			await sqlClient.unsafe("SELECT pg_notify($1, $2)", [validChannel, payload]);
		},
		async close(): Promise<void> {
			if (ownsClient) await sqlClient.end?.();
		},
	};
}
