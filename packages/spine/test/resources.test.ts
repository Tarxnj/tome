import { once } from "node:events";
import { createServer } from "node:http";
import { createClient } from "@tome/spine/client";
import { createLivePublisher, httpLiveTransport, openLiveResource } from "@tome/spine/live";
import { HttpError, sendJson, serveResource } from "@tome/spine/http";
import { remoteResource, sqliteResource } from "@tome/spine/resources";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { Type } from "typebox";
import { expect, it } from "vitest";

const counter = {
	view: Type.Integer(),
	change: Type.Object({ add: Type.Integer() }, { additionalProperties: false }),
	result: Type.Integer({ maximum: 10 }),
};
it("binds local and network calls to the same policy and validates outputs before commit", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	await db.exec("CREATE TABLE stats (n INTEGER NOT NULL);INSERT INTO stats VALUES(0)");
	let allowed = true;
	const local = sqliteResource(counter, db, {
		async authorize(_sql, action) {
			if (!allowed) throw new HttpError(403, "Access ended.");
			return action;
		},
		async read(sql, action) {
			expect(action).toBe("read");
			return (await sql.get<{ n: number }>("SELECT n FROM stats"))?.n ?? 0;
		},
		async change(sql, action, { add }) {
			expect(action).toBe("change");
			await sql.run("UPDATE stats SET n=n+?", add);
			return (await sql.get<{ n: number }>("SELECT n FROM stats"))?.n ?? 0;
		},
	});
	const publisher = createLivePublisher();
	const server = createServer(async (req, res) => {
		const url = new URL(req.url ?? "/", "http://test.invalid");
		try {
			await serveResource({ req, res, url, method: req.method ?? "GET" }, local, 64, {
				publisher,
				scope: "session",
			});
		} catch (error) {
			const known = error instanceof HttpError;
			sendJson(res, known ? error.status : 500, { error: known ? error.message : "Invalid result" });
		}
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("Missing address");
		const origin = `http://127.0.0.1:${address.port}`;
		const client = createClient({ origin });
		const remote = remoteResource(counter, client, "/counter");
		expect(await local.change({ add: 2 })).toBe(2);
		expect(await remote.read()).toBe(2);
		const live = openLiveResource(counter, httpLiveTransport<typeof counter>(client.requestJson, "/counter"));
		const stop = live.subscribe(() => {});
		try {
			await live.refresh();
			expect(live.getSnapshot()).toEqual({ status: "ready", value: 2 });
			allowed = false;
			await live.refresh();
			expect(live.getSnapshot().status).toBe("unavailable");
		} finally {
			stop();
			allowed = true;
		}
		expect(await remote.change({ add: 3 })).toBe(5);
		expect(await local.read()).toBe(5);
		await expect(remote.change({ add: 6 })).rejects.toThrow("Invalid result");
		expect(await local.read()).toBe(5);
		expect((await fetch(`${origin}/counter`, { method: "PATCH" })).status).toBe(405);
		expect((await fetch(`${origin}/counter`, { method: "POST", body: '{"add":2,"actor":"owner"}' })).status).toBe(
			400,
		);
		await expect(remote.change({ add: 1.5 })).rejects.toThrow();
		allowed = false;
		await expect(local.read()).rejects.toThrow("Access ended.");
		await expect(remote.read()).rejects.toThrow("Access ended.");
		await expect(remote.change({ add: 2 })).rejects.toThrow("Access ended.");
		allowed = true;
		expect(await local.read()).toBe(5);
	} finally {
		server.close();
		await once(server, "close");
		await db.close();
	}
});

it("captures inputs before waiting for authorization and rolls back results that cannot travel over JSON", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		await db.exec("CREATE TABLE accepted (id INTEGER NOT NULL)");
		const contract = { view: Type.Integer(), change: Type.Object({ list: Type.Unknown() }), result: Type.Unknown() };
		let invalid = false;
		const resource = sqliteResource(contract, db, {
			async authorize() {
				return 1;
			},
			async read(sql) {
				return (await sql.get<{ n: number }>("SELECT count(*) AS n FROM accepted"))?.n ?? 0;
			},
			async change(sql, id, input) {
				await sql.run("INSERT INTO accepted VALUES (?)", id);
				return invalid ? BigInt(1) : input.list;
			},
		});
		const list = [1];
		const change = resource.change({ list });
		list.push(2);
		await expect(change).resolves.toEqual([1]);
		invalid = true;
		await expect(resource.change({ list })).rejects.toThrow();
		await expect(resource.change({ list: [Infinity] })).rejects.toThrow();
		expect(await resource.read()).toBe(1);
	} finally {
		await db.close();
	}
});

it("keeps authorization and reads in one transaction on stores without a read pool", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		Reflect.defineProperty(db, "readTransaction", { value: undefined });
		const resource = sqliteResource(counter, db, {
			async authorize(sql) {
				return sql;
			},
			async read(sql, authorized) {
				expect(sql).toBe(authorized);
				return 1;
			},
			async change() {
				throw new Error("Invalid change reached the handler");
			},
		});
		await expect(resource.read()).resolves.toBe(1);
		const unsupported = new Proxy(
			{ add: 2 },
			{
				ownKeys() {
					throw "adapter unavailable";
				},
			},
		);
		await expect(resource.change(unsupported)).rejects.toThrow("Invalid change.");
	} finally {
		await db.close();
	}
});
