import { expect, it, onTestFinished, vi } from "vitest";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { openNodeSqliteDatabase } from "../src/sqlite/node.ts";
import {
	RequestCredentials,
	PairingCodes,
	SignInAttempts,
	issueInvitation,
	redeemInvitation,
	credentialHash,
	parseCookieHeader,
	remoteOriginAllowed,
} from "../src/auth/node.ts";

async function fixture() {
	const db = await openNodeSqliteDatabase(":memory:");
	onTestFinished(() => db.close());
	return db;
}
it("validates request origin, hostname and credentials independently", () => {
	const request = (headers: Record<string, string>, method = "GET") =>
		Object.assign(new IncomingMessage(new Socket()), { headers, method });
	const auth = new RequestCredentials({
		origins: ["https://desk.local"],
		cookie: "desk",
		header: "x-agent",
		protocol: "test-token",
	});
	expect(auth.isHostAllowed(request({}))).toBe(false);
	expect(auth.isHostAllowed(request({ host: "localhost:4000" }))).toBe(true);
	expect(auth.isHostAllowed(request({ host: "localhost:outside" }))).toBe(false);
	expect(auth.isOriginAllowed(request({ origin: "tauri://localhost" }))).toBe(false);
	expect(auth.isCrossSiteFetch(request({ "sec-fetch-site": "same-site" }))).toBe(true);
	expect(auth.isCrossSiteFetch(request({}))).toBe(false);
	expect(auth.isCrossSiteFetch(request({ "sec-fetch-site": "cross-site" }))).toBe(true);
	expect(remoteOriginAllowed(request({}), "https://desk.local")).toBe(true);
	expect(remoteOriginAllowed(request({ upgrade: "websocket" }), "https://desk.local")).toBe(false);
	expect(remoteOriginAllowed(request({ "sec-fetch-site": "cross-site" }, "HEAD"), "https://desk.local")).toBe(false);
	expect(remoteOriginAllowed(request({}, "POST"), "https://desk.local")).toBe(false);
	expect(remoteOriginAllowed(request({ origin: "https://desk.local" }, "POST"), "https://desk.local")).toBe(true);
	expect(auth.hasValidToken(request({ authorization: "Bearer short" }))).toBe(false);
	expect(parseCookieHeader("malformed; =missing;=empty; valid=a=b")).toEqual({ valid: "a=b" });
	expect(auth.hasValidToken(request({ cookie: `desk=${auth.token}; desk=duplicate` }))).toBe(false);
	expect(auth.hasValidToken(request({ cookie: `desk=${auth.token}` }))).toBe(true);
	expect(auth.hasValidToken(request({ "sec-websocket-protocol": `test-token.${auth.token}` }))).toBe(true);
	expect(auth.hasValidToken(request({ "x-agent": auth.token }))).toBe(true);
	expect(auth.hasValidToken(request({ authorization: `Bearer ${auth.token}` }))).toBe(true);
	expect(auth.hasValidToken(request({ "x-tome-token": auth.token }))).toBe(false);
	expect(parseCookieHeader("__proto__=t; alias=a=b").alias).toBe("a=b");
	auth.addAllowedHost("Desk.Local");
	expect(auth.isHostAllowed(request({ host: "desk.local" }))).toBe(true);
	expect(auth.isHostAllowed(request({ host: "localhost:4000" }))).toBe(false);
	expect(auth.isCrossSiteFetch(request({ "sec-fetch-site": "same-site", origin: "https://desk.local" }))).toBe(false);
	expect(auth.isCrossSiteFetch(request({ "sec-fetch-site": "same-site", origin: "https://other.local" }))).toBe(true);
	expect(auth.isCrossSiteFetch(request({ "sec-fetch-site": "same-origin" }))).toBe(false);
	expect(auth.cookieHeader()).toBe(`desk=${auth.token}; Path=/; HttpOnly; SameSite=Strict`);
	expect(() => new RequestCredentials().cookieHeader()).toThrow("cookie name");
	expect(() => new RequestCredentials({ cookie: "a; invalid" })).toThrow();
});
it("claims one pairing code atomically, consumes failed attempts and cancels only the matching generation", async () => {
	const db = await fixture();
	expect(() => new PairingCodes(db, { table: "device_codes", lifetimeMs: 0 })).toThrow(/lifetime/);
	expect(() => new PairingCodes(db, { table: "device_codes", attempts: 0 })).toThrow(/attempts/);
	let now = 1000;
	const pairing = new PairingCodes(db, { table: "device_codes", lifetimeMs: 1000, attempts: 2, now: () => now });
	await pairing.initialize();
	const first = await pairing.issue();
	const second = await pairing.issue();
	expect(first.expires).not.toBe(second.expires);
	await pairing.cancel(first.expires);
	expect(await pairing.pending()).toBe(second.expires);
	await expect(
		pairing.redeem(second.code, async () => {
			throw Error("missing store");
		}),
	).rejects.toThrow("missing store");
	let stored = "";
	const claim = () =>
		pairing.redeem(second.code, async (_tx, hash) => {
			stored = hash;
		});
	const both = await Promise.all([claim(), claim()]);
	const result = both.find((t) => t !== undefined);
	expect(result && credentialHash(result)).toBe(stored);
	expect(both.filter((t) => t !== undefined)).toHaveLength(1);
	const third = await pairing.issue();
	for (let i = 0; i < 2; i++) expect(await pairing.redeem("x", async () => {})).toBeUndefined();
	expect(await pairing.pending()).toBeUndefined();
	expect(await pairing.redeem(third.code, async () => {})).toBeUndefined();
	const fourth = await pairing.issue();
	now = fourth.expires;
	expect(await pairing.redeem(fourth.code, async () => {})).toBeUndefined();
	expect(() => new PairingCodes(db, { table: "bad-name" })).toThrow();
});
it("replaces a numeric code with one opaque pass and grants only the first redemption", async () => {
	const db = await fixture();
	const codes = new PairingCodes(db, { table: "private_codes" });
	await codes.initialize();
	const digits = await codes.issue();
	const pass = await codes.issue("token");
	expect(pass.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
	expect(JSON.stringify(await db.all("SELECT * FROM private_codes"))).not.toContain(pass.code);
	await codes.cancel(digits.expires);
	const redeemed = vi.fn(async () => {});
	expect(await codes.redeem(digits.code, redeemed)).toBeUndefined();
	const results = await Promise.all([codes.redeem(pass.code, redeemed), codes.redeem(pass.code, redeemed)]);
	expect(results.filter(Boolean)).toHaveLength(1);
	expect(redeemed).toHaveBeenCalledTimes(1);
});

it("refuses to display a pairing code that SQLite did not save", async () => {
	const db = await fixture();
	const codes = new PairingCodes(db, { table: "phone_codes" });
	await codes.initialize();
	await db.exec("CREATE TRIGGER pending BEFORE INSERT ON phone_codes BEGIN SELECT RAISE(IGNORE); END");
	await expect(codes.issue()).rejects.toThrow("Unable to save pairing code");
	expect(await codes.pending()).toBeUndefined();
});

it("redeems an invitation once and rolls back when application permission has changed", async () => {
	const db = await fixture();
	await db.exec(
		"CREATE TABLE people(id TEXT PRIMARY KEY, invite_hash TEXT UNIQUE, session_hash TEXT UNIQUE, expires INTEGER)",
	);
	const first = issueInvitation(60000);
	await db.run("INSERT INTO people VALUES ('guest',?,NULL,?)", first.hash, first.expires);
	const input = { table: "people", id: "guest", token: first.token, lifetimeMs: 60000 };
	await expect(
		redeemInvitation(db, input, async () => {
			throw Error("no permission");
		}),
	).rejects.toThrow("no permission");
	const access = () =>
		redeemInvitation(db, input, async (tx) => (await tx.get<{ id: string }>("SELECT id FROM people"))?.id);
	const both = await Promise.all([access(), access()]);
	const result = both.find((s) => s !== undefined);
	expect(both.filter(Boolean)).toHaveLength(1);
	expect(result?.value).toBe("guest");
	expect(await db.get("SELECT invite_hash,session_hash FROM people")).toEqual({
		invite_hash: null,
		session_hash: credentialHash(result?.session ?? ""),
	});
	const expired = issueInvitation(1000, 1234);
	await db.run("INSERT INTO people VALUES('stale',?,NULL,?)", expired.hash, expired.expires);
	expect(
		await redeemInvitation(db, { ...input, token: expired.token, id: "stale" }, async () => true),
	).toBeUndefined();
});

it("does not let delayed cancellations consume newer codes created within the same millisecond", async () => {
	const db = await fixture();
	const codes = new PairingCodes(db, { table: "phone_codes", now: () => 1234 });
	await codes.initialize();
	const first = await codes.issue();
	await codes.issue();
	const third = await codes.issue();
	await codes.cancel(first.expires);
	expect(await codes.pending()).toBe(third.expires);
	await codes.cancel(third.expires);
	const next = await codes.issue();
	await codes.cancel(third.expires);
	await codes.cancel(first.expires);
	expect(await codes.pending()).toBe(next.expires);
	expect(await codes.redeem(next.code, async () => {})).toBeTypeOf("string");
	const after = await codes.issue();
	await codes.cancel(first.expires);
	expect(await codes.pending()).toBe(after.expires);
	expect(after.expires).toBeLessThanOrEqual(first.expires + 4);
});

it("isolates simultaneous sign-ins and ignores replaced, cancelled and expired callbacks", async () => {
	const signIn = new SignInAttempts<{ name: string }>();
	const one = (id: string) => signIn.start(id, async (state) => ({ name: state }));
	const accept = (state: string) => signIn.redeem(state, async ({ name }) => name);
	const first = await one("notes");
	const other = await one("mail");
	const latest = await one("notes");
	await expect(accept(first.state)).rejects.toThrow(/cancelled/);
	expect(await accept(other.state)).toBe(other.state);
	await expect(accept(other.state)).rejects.toThrow(/expired/);
	const exchange = Promise.withResolvers<string>();
	const finish = signIn.redeem(latest.state, () => exchange.promise);
	signIn.cancel("notes");
	exchange.resolve("cancelled");
	await expect(finish).rejects.toThrow(/cancelled/);
	const late = await one("notes");
	const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 600_001);
	try {
		await expect(accept(late.state)).rejects.toThrow(/expired/);
	} finally {
		now.mockRestore();
	}
	await expect(
		signIn.start("notes", async () => {
			throw new Error("unavailable");
		}),
	).rejects.toThrow("unavailable");
	expect((await one("notes")).state).not.toBe(late.state);
});

it("does not leave unfinished sign-ins waiting for a provider on replacement, expiry or close", async () => {
	vi.useFakeTimers();
	try {
		const attempts = new SignInAttempts<{ id: string }>();
		const pending = Promise.withResolvers<{ id: string }>();
		const stopped: string[] = [];
		const open = (id: string) =>
			attempts
				.start(id, (_state, signal) => {
					signal.addEventListener("abort", () => stopped.push(id));
					return pending.promise;
				})
				.catch((e: unknown) => e);
		const mail = open("mail");
		const notes = open("notes");
		const next = open("notes");
		expect(stopped).toEqual(["notes"]);
		expect(await notes).toMatchObject({ message: expect.stringMatching(/cancelled/) });
		await vi.advanceTimersByTimeAsync(600_001);
		expect(stopped).toEqual(["notes", "mail", "notes"]);
		expect(await mail).toMatchObject({ message: expect.stringMatching(/expired/) });
		expect(await next).toBeInstanceOf(Error);
		const files = open("files");
		attempts.close();
		expect(stopped.at(-1)).toBe("files");
		expect(await files).toBeInstanceOf(Error);
		await expect(attempts.start("files", async () => ({ id: "files" }))).rejects.toThrow(/closed/);
		pending.resolve({ id: "stale" });
	} finally {
		vi.useRealTimers();
	}
});

it("keeps one active attempt per account even if cancellation immediately starts the next one", async () => {
	const owner = new SignInAttempts<{ label: string }>();
	const started = Promise.withResolvers<string>();
	await owner.start("board", async (_, signal) => {
		signal.addEventListener(
			"abort",
			() => {
				void owner
					.start("board", async () => ({ label: "latest" }))
					.then(({ state }) => started.resolve(state), started.reject);
			},
			{ once: true },
		);
		return { label: "first" };
	});
	const prepare = vi.fn(async () => ({ label: "replaced" }));
	await expect(owner.start("board", prepare)).rejects.toThrow(/cancelled/);
	expect(prepare).not.toHaveBeenCalled();
	let observed: AbortSignal | undefined;
	await expect(
		owner.redeem(await started.promise, async (data, signal) => {
			observed = signal;
			return data.label;
		}),
	).resolves.toBe("latest");
	expect(observed?.aborted).toBe(false);
	owner.close();
});
