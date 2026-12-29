import { expect, it, onTestFinished } from "vitest";
import { WebDavReplicaStore } from "../src/backup/node.ts";
import { webdavFixture } from "./fixtures/webdav.ts";

async function setup() {
	const dav = await webdavFixture();
	onTestFinished(dav.close);
	const options = { url: dav.url.slice(0, -1), username: "fixture", password: "local-password", ca: dav.ca };
	return { dav, options, store: new WebDavReplicaStore(options) };
}

it("distinguishes missing objects and expired sign-in from oversized backup content", async () => {
	const { dav, store } = await setup();
	dav.replyOnce("GET", 404, "Not Found");
	await expect(store.read("missing", 1)).resolves.toBeUndefined();
	dav.replyOnce("GET", 403, "Access denied");
	await expect(store.read("private", 1)).rejects.toThrow(/sign-in/);
	dav.replyOnce("GET", 200, "payload");
	await expect(store.read("data", 6)).rejects.toThrow(/size limit/);
	dav.replyOnce("GET", 200, "payload");
	expect((await store.read("data", 7))?.toString()).toBe("payload");
	await expect(store.read("data", Number.NaN)).rejects.toThrow(/size limit/);
	await expect(store.read("../other", 4)).rejects.toThrow(/name/);
});

it("decodes escaped folder paths, ignores other files and refuses partial or unrelated listings", async () => {
	const { dav, store } = await setup();
	function list(...values: string[]) {
		dav.replyOnce(
			"PROPFIND",
			207,
			`<d:multistatus xmlns:d="DAV:">${values.map((value) => `<d:response><d:href>${value}</d:href></d:response>`).join("")}</d:multistatus>`,
		);
		return store.list();
	}
	expect(
		await list(
			"/backup",
			"/backup/",
			"rev-&#49;-index",
			"/backup/rev-&#x31;-index",
			"/backup/&amp;&lt;&gt;&quot;&apos;",
			"other%2Ffile",
		),
	).toEqual(["rev-1-index"]);
	for (const value of ["", "&#0;", "&#x110000;", "&AMP;", "/sibling/private", "https://outside.invalid/backup/a"])
		await expect(list(value)).rejects.toThrow(/listing/);
	for (const xml of ["<!DOCTYPE m><multistatus/>", "<other/>", "<multistatus><href>rev-1-index</href>"]) {
		dav.replyOnce("PROPFIND", 207, xml);
		await expect(store.list()).rejects.toThrow(/listing/);
	}
});

it("leaves a preexisting probe untouched and requires create-only server-side copy before enabling backups", async () => {
	const { dav, store } = await setup();
	dav.replyOnce("PUT", 412);
	await expect(store.check()).rejects.toThrow(/conditional PUT/);
	expect(dav.events.filter((event) => event.method === "DELETE")).toEqual([]);
	dav.replyOnce("COPY", 405);
	await expect(store.check()).rejects.toThrow(/405/);
	expect(dav.objects.size).toBe(0);
	dav.replyOnce("COPY", 412);
	await expect(store.check()).rejects.toThrow(/COPY/);
	expect(dav.objects.size).toBe(0);
	dav.replyOnce("GET", 404);
	await expect(store.check()).rejects.toThrow(/conditional PUT/);
	expect(dav.objects.size).toBe(0);
	await store.check();
	expect(dav.objects.size).toBe(0);
	dav.ignoreConditions("COPY");
	await expect(store.check()).rejects.toThrow(/COPY/);
	expect(dav.objects.size).toBe(0);
});

it("reports individual request failures and enforces the HTTP response deadline", async () => {
	const { store, options, dav } = await setup();
	expect(() => new WebDavReplicaStore({ ...options, username: "name:other" })).toThrow(/colon/);
	for (const [method, action] of [
		["GET", () => store.read("test", 32)],
		["PUT", () => store.create("test", Buffer.alloc(0))],
		["COPY", () => store.copy("test", "target")],
		["DELETE", () => store.remove("test")],
	] as const) {
		dav.replyOnce(method, 507);
		await expect(action()).rejects.toThrow(/507/);
	}
	for (const code of [200, 204]) {
		dav.replyOnce("PUT", code);
		expect(await store.create("test", Buffer.alloc(0))).toBe(true);
		dav.replyOnce("COPY", code === 200 ? 201 : code);
		expect(await store.copy("test", "target")).toBe(true);
	}
	for (const code of [200, 204, 404]) {
		dav.replyOnce("DELETE", code);
		await store.remove("test");
	}
	dav.replyOnce("GET", 0);
	await expect(new WebDavReplicaStore({ ...options, timeoutMs: 100 }).read("test", 32)).rejects.toThrow(/timed out/);
});
