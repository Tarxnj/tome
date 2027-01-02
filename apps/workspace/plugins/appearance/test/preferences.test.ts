import { afterEach, describe, expect, it, vi } from "vitest";
import { openEventsWs, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

const preferences = "/api/preferences";
const photo = `${preferences}/photo`;
const png = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
	"base64",
);
const upload = { method: "PUT", headers: { "content-type": "image/png" }, body: png };
const patch = (changes: unknown, initialize = false) => ({
	method: "PATCH",
	body: JSON.stringify({ changes, initialize }),
	headers: { "content-type": "application/json" },
});

afterEach(() => {
	vi.unstubAllEnvs();
});

async function sessions() {
	vi.stubEnv("TOME_A2A_TOKEN", crypto.randomUUID());
	const { server, api, pairPhone } = await startServer(true);
	const { listener, cookie, origin } = await pairPhone();
	const phone = (path: string, init?: RequestInit) =>
		fetch(listener + path, { ...init, headers: { cookie, origin, ...init?.headers } });
	expect((await phone("/api/bootstrap")).status).toBe(200);
	return { server, api, phone, listener };
}

describe("paired interface preferences", () => {
	it("merges independent edits, ignores late setup and announces only real changes without content", async () => {
		const { server, api, phone } = await sessions();
		const { ws, events } = await openEventsWs(server);
		try {
			expect((await api(preferences)).data).toMatchObject({ revision: 0, preferences: {}, photoId: null });
			const first = await api(preferences, patch({ textSize: "Large", language: "fr" }, true));
			expect(first.status).toBe(200);
			expect(await (await phone(preferences, patch({ textSize: "Medium" }, true))).json()).toEqual(first.data);
			await Promise.all([api(preferences, patch({ chatBlur: 7 })), phone(preferences, patch({ motion: "Still" }))]);
			const current = await (await phone(preferences)).json();
			expect(current).toMatchObject({
				revision: 3,
				preferences: { textSize: "Large", language: "fr", chatBlur: 7, motion: "Still" },
			});
			expect((await api(preferences, patch({ motion: "Still" }))).data).toEqual(current);
			await waitFor(() => events.filter((event) => event.type === "preferences.updated").length === 3 || undefined);
			expect(events.filter((event) => event.type === "preferences.updated")).toEqual(
				Array(3).fill({ type: "preferences.updated" }),
			);
		} finally {
			ws.close();
		}
	});

	it("serves private wallpaper bytes only to that owner and invalidates stale photo links", async () => {
		const { server, api, phone, listener } = await sessions();
		const saved = await api<{ photoId: string }>(photo, upload);
		expect(saved.status).toBe(200);
		expect(saved.data).toMatchObject({ preferences: { wallpaper: "Photo" }, revision: 1 });
		expect((await api(photo, upload)).data).toEqual(saved.data);
		const path = `${photo}?id=${saved.data.photoId}`;
		const response = await phone(path);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/png");
		expect(response.headers.get("cache-control")).toContain("no-store");
		expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
		for (const resource of [preferences, path]) {
			const denied = await fetch(listener + resource, { redirect: "manual" });
			expect(denied.ok).toBe(false);
		}
		expect((await api(photo, { ...upload, body: "broken" })).status).toBe(400);
		expect((await api(photo, { ...upload, headers: { "content-type": "image/jpeg" } })).status).toBe(400);
		expect((await api(preferences)).data).toEqual(saved.data);
		await server.db.sqlite.run(
			"INSERT INTO tome_app_workspace_owners(id,name,created_at,workspace) VALUES('other','Other',?,'shared')",
			new Date().toISOString(),
		);
		await server.db.sqlite.run("UPDATE tome_app_devices SET owner_id='other'");
		expect((await phone(path)).status).toBe(404);
		expect(await (await phone(preferences)).json()).toMatchObject({ revision: 0, preferences: {}, photoId: null });
		expect((await phone(photo, upload)).ok).toBe(true);
		expect((await phone(path)).status).toBe(404);
		await server.db.sqlite.run("UPDATE tome_app_devices SET owner_id=NULL");
		expect((await phone(photo, { method: "DELETE" })).ok).toBe(true);
		expect((await phone(path)).status).toBe(404);
		expect((await api(preferences)).data).toMatchObject({ preferences: { wallpaper: "Plain" }, photoId: null });
	});

	it("accepts display settings only and leaves credentials, drafts and executable UI assignments on their device", async () => {
		const { api } = await startServer();
		for (const changes of [
			{ chatBlur: 17 },
			{ wallpaper: "Photo" },
			{ language: "invalid" },
			{ token: "private" },
			{ draft: "private" },
			{ projects: { "p-1": { workspace: "code" } } },
			{ shortcuts: { badAction: "x" } },
			{ layout: { current: { pinned: [], widgets: [], width: 420, token: "extra" }, saved: [] } },
		])
			expect((await api(preferences, patch(changes))).status).toBe(400);
		expect((await api(preferences)).data).toMatchObject({ revision: 0, preferences: {} });
		const projects = { "p-1": { layout: "Review", panel: "files" } };
		expect((await api(preferences, patch({ projects }))).data).toMatchObject({ preferences: { projects } });
		expect((await api(preferences, patch({ projects: { "p-2": { panel: "notes" } } }))).data).toMatchObject({
			preferences: { projects: { ...projects, "p-2": { panel: "notes" } } },
		});
		expect((await api(preferences, patch({ projects: { "p-1": null } }))).data).toMatchObject({
			preferences: { projects: { "p-2": { panel: "notes" } } },
		});
	});
});
