import type { PostgresExecutor, PostgresQueryResult, PostgresValue } from "@tome/core/engine";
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

const VALID_PREFIX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const VALID_CHANNEL = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function validatePostgresSchemaPrefix(prefix: string): string {
	if (!VALID_PREFIX.test(prefix) || prefix.length > 40) {
		throw new RangeError(`Invalid PostgreSQL table prefix "${prefix}"`);
	}
	return prefix;
}

export function validatePostgresChannel(channel: string): string {
	if (!VALID_CHANNEL.test(channel) || channel.length > 60) {
		throw new RangeError(`Invalid PostgreSQL LISTEN/NOTIFY channel "${channel}"`);
	}
	return channel;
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

function stableLockKey(name: string): number {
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
	const lockKey = stableLockKey(schemaTable);
	return db.transaction(async (tx) => {
		await tx.query("SELECT pg_advisory_xact_lock($1)", [lockKey]);
		await tx.exec(
			`CREATE TABLE IF NOT EXISTS ${schemaTable} (
				id INTEGER PRIMARY KEY CHECK (id = 1),
				version INTEGER NOT NULL
			)`,
		);
		const row = (await tx.query<{ version: number | string }>(`SELECT version FROM ${schemaTable} WHERE id = 1`))
			.rows[0];
		let current = row ? toNumber(row.version) : 0;
		const supported = migrations.at(-1)?.version ?? 0;
		if (current > supported) {
			throw new Error(`PostgreSQL schema version ${current} is newer than supported version ${supported}`);
		}
		for (const migration of migrations) {
			if (migration.version <= current) continue;
			for (const statement of migration.statements) {
				await tx.exec(statement);
			}
			current = migration.version;
			await tx.query(
				`INSERT INTO ${schemaTable} (id, version) VALUES (1, $1)
				 ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version`,
				[current],
			);
		}
		return current;
	});
}

export function fromPgPool(
	pool: PgLikePool,
	options?: { readonly persistent?: boolean; readonly ownsPool?: boolean },
): PostgresDatabase {
	const persistent = options?.persistent ?? true;
	const ownsPool = options?.ownsPool ?? false;
	return {
		persistent,
		async query<T extends object = Record<string, unknown>>(
			sql: string,
			params?: readonly PostgresValue[],
		): Promise<PostgresQueryResult<T>> {
			const res = await pool.query<T>(sql, params ? [...params] : undefined);
			return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
		},
		async exec(sql: string): Promise<void> {
			await pool.query(sql);
		},
		async transaction<T>(callback: (tx: PostgresExecutor) => Promise<T>): Promise<T> {
			const client = await pool.connect();
			let result: T;
			try {
				await client.query("BEGIN");
				const tx: PostgresExecutor = {
					async query<R extends object = Record<string, unknown>>(
						sql: string,
						params?: readonly PostgresValue[],
					): Promise<PostgresQueryResult<R>> {
						const res = await client.query<R>(sql, params ? [...params] : undefined);
						return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
					},
					async exec(sql: string): Promise<void> {
						await client.query(sql);
					},
				};
				result = await callback(tx);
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
			let closed = false;
			let stopClient: (() => Promise<void>) | undefined;
			let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
			let reconnectAttempt = 0;
			let connecting: Promise<void> | undefined;

			const scheduleReconnect = () => {
				if (closed || reconnectTimer !== undefined) return;
				const delayMs = Math.min(30_000, 100 * 2 ** Math.min(reconnectAttempt, 8));
				reconnectAttempt++;
				reconnectTimer = setTimeout(() => {
					reconnectTimer = undefined;
					if (closed) return;
					connecting = attach(true).catch(scheduleReconnect);
				}, delayMs);
				if (typeof reconnectTimer === "object" && "unref" in reconnectTimer) reconnectTimer.unref();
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
					if (!("payload" in msg) || msg.payload == null) onNotification("");
					else if (typeof msg.payload === "string") onNotification(msg.payload);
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
				if (isReconnect && !closed) onNotification("");
			};

			await attach(false);
			return async () => {
				if (closed) return;
				closed = true;
				clearTimeout(reconnectTimer);
				await connecting;
				await stopClient?.();
			};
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

export function fromPglite(
	pglite: PgliteLike,
	options?: { readonly persistent?: boolean; readonly ownsClient?: boolean },
): PostgresDatabase {
	const persistent = options?.persistent ?? false;
	const ownsClient = options?.ownsClient ?? false;
	const listen = pglite.listen?.bind(pglite);
	return {
		persistent,
		async query<T extends object = Record<string, unknown>>(
			sql: string,
			params?: readonly PostgresValue[],
		): Promise<PostgresQueryResult<T>> {
			const res = await pglite.query<T>(sql, params ? [...params] : undefined);
			return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
		},
		async exec(sql: string): Promise<void> {
			await pglite.exec(sql);
		},
		async transaction<T>(callback: (tx: PostgresExecutor) => Promise<T>): Promise<T> {
			return pglite.transaction(async (rawTx) => {
				const tx: PostgresExecutor = {
					async query<R extends object = Record<string, unknown>>(
						sql: string,
						params?: readonly PostgresValue[],
					): Promise<PostgresQueryResult<R>> {
						const res = await rawTx.query<R>(sql, params ? [...params] : undefined);
						return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
					},
					async exec(sql: string): Promise<void> {
						await rawTx.exec(sql);
					},
				};
				return callback(tx);
			});
		},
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

export function fromPostgresJs(
	sqlClient: PostgresJsLike,
	options?: { readonly persistent?: boolean; readonly ownsClient?: boolean },
): PostgresDatabase {
	const persistent = options?.persistent ?? true;
	const ownsClient = options?.ownsClient ?? false;
	const listen = sqlClient.listen?.bind(sqlClient);
	return {
		persistent,
		async query<T extends object = Record<string, unknown>>(
			sql: string,
			params?: readonly PostgresValue[],
		): Promise<PostgresQueryResult<T>> {
			const rows = await sqlClient.unsafe<T>(sql, params ? [...params] : undefined);
			return { rows, rowCount: rows.count ?? rows.length };
		},
		async exec(sql: string): Promise<void> {
			await sqlClient.unsafe(sql);
		},
		async transaction<T>(callback: (tx: PostgresExecutor) => Promise<T>): Promise<T> {
			return sqlClient.begin(async (rawTx) => {
				const tx: PostgresExecutor = {
					async query<R extends object = Record<string, unknown>>(
						sql: string,
						params?: readonly PostgresValue[],
					): Promise<PostgresQueryResult<R>> {
						const rows = await rawTx.unsafe<R>(sql, params ? [...params] : undefined);
						return { rows, rowCount: rows.count ?? rows.length };
					},
					async exec(sql: string): Promise<void> {
						await rawTx.unsafe(sql);
					},
				};
				return callback(tx);
			});
		},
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
