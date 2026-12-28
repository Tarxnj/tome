import { writeOne, type PostgresExecutor } from "./database.ts";

type Scope = "conv_create" | "append" | "state" | "usage" | "boundary" | "settle";

export async function readIdempotency(tx: PostgresExecutor, prefix: string, scope: Scope, key: string) {
	return (
		await tx.query<{ result_json: string }>(
			`SELECT result_json FROM ${prefix}idempotency WHERE scope = $1 AND idempotency_key = $2`,
			[scope, key],
		)
	).rows[0];
}

export async function writeIdempotency(
	tx: PostgresExecutor,
	prefix: string,
	scope: Scope,
	key: string,
	result: string,
	createdAt?: number,
): Promise<void> {
	await writeOne(
		tx,
		`${scope} idempotency receipt`,
		`INSERT INTO ${prefix}idempotency (scope, idempotency_key, result_json, created_at)
		 VALUES ($1, $2, $3, ${createdAt === undefined ? "DEFAULT" : "$4"}) ON CONFLICT DO NOTHING`,
		[scope, key, result, ...(createdAt === undefined ? [] : [createdAt])],
	);
}
