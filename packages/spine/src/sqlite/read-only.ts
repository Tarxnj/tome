import type { SqliteExecutor } from "./database.ts";

function skipSqlTrivia(sql: string, index: number): number {
	while (index < sql.length) {
		const ch = sql.charAt(index);
		if (/\s/.test(ch)) {
			index++;
			continue;
		}
		if (ch === "-" && sql[index + 1] === "-") {
			index += 2;
			while (index < sql.length && sql[index] !== "\n") index++;
			continue;
		}
		if (ch === "/" && sql[index + 1] === "*") {
			index += 2;
			while (index < sql.length && !(sql[index] === "*" && sql[index + 1] === "/")) index++;
			index = Math.min(sql.length, index + 2);
			continue;
		}
		break;
	}
	return index;
}

function readSqlWord(sql: string, index: number): { readonly word: string; readonly next: number } {
	let end = index;
	while (end < sql.length && /[A-Za-z0-9_$]/.test(sql.charAt(end))) end++;
	return { word: sql.slice(index, end).toUpperCase(), next: end };
}

function skipQuotedSql(sql: string, index: number): number {
	const end = sql[index] === "[" ? "]" : sql.charAt(index);
	let i = index + 1;
	while (i < sql.length) {
		if (sql[i++] !== end) continue;
		if (end === "]" || sql[i] !== end) break;
		i++;
	}
	return i;
}

function isReadOnlyWithSql(statement: string, startIndex: number): boolean {
	let i = startIndex;
	let depth = 0;
	while (i < statement.length) {
		i = skipSqlTrivia(statement, i);
		if (i >= statement.length) return false;
		const ch = statement.charAt(i);
		if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
			i = skipQuotedSql(statement, i);
			continue;
		}
		if (ch === "(") {
			depth++;
			i++;
			continue;
		}
		if (ch === ")") {
			if (depth === 0) return false;
			depth--;
			i++;
			if (depth === 0) {
				i = skipSqlTrivia(statement, i);
				if (i >= statement.length) return false;
				if (statement[i] === ",") {
					i++;
					continue;
				}
				const next = readSqlWord(statement, i);
				if (next.word === "AS") {
					i = next.next;
					continue;
				}
				return next.word === "SELECT" || next.word === "VALUES";
			}
			continue;
		}
		i++;
	}
	return false;
}

function hasMultipleSqlStatements(statement: string): boolean {
	if (!statement.includes(";")) return false;
	let i = 0;
	while (i < statement.length) {
		i = skipSqlTrivia(statement, i);
		if (i >= statement.length) return false;
		const ch = statement.charAt(i);
		if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
			i = skipQuotedSql(statement, i);
			continue;
		}
		if (ch === ";") return skipSqlTrivia(statement, i + 1) < statement.length;
		i++;
	}
	return false;
}

export function isPureReadSql(statement: string, inspect = true): boolean {
	if (hasMultipleSqlStatements(statement)) return false;
	const first = readSqlWord(statement, skipSqlTrivia(statement, 0));
	if (first.word === "SELECT" || first.word === "VALUES") return true;
	if (first.word === "WITH") return isReadOnlyWithSql(statement, first.next);
	return inspect && (first.word === "EXPLAIN" || (first.word === "PRAGMA" && !statement.includes("=")));
}

const readers = new WeakSet<SqliteExecutor>();

// A database and its observation layer can both request a read handle for the same snapshot.
export function readOnly(sql: SqliteExecutor): SqliteExecutor {
	if (readers.has(sql)) return sql;
	const reject = async (): Promise<never> => {
		throw new Error("Cannot mutate a readonly SQLite snapshot");
	};
	const query = (statement: string) => {
		if (!isPureReadSql(statement, false))
			throw new Error("Cannot mutate a readonly SQLite snapshot. Use a single SELECT or WITH query, or VALUES.");
	};
	const reader: SqliteExecutor = {
		exec: reject,
		run: reject,
		runCounted: reject,
		get: async (statement, ...params) => {
			query(statement);
			return sql.get(statement, ...params);
		},
		all: async (statement, ...params) => {
			query(statement);
			return sql.all(statement, ...params);
		},
	};
	readers.add(reader);
	return reader;
}
