import { expect, it } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start } = useChatHost();
const profile = "agent-tome";
const endpoint = (id = profile) => `/api/session-guide?profile=${id}`;
const put = (chat: string, stage: string) => ({ method: "PUT", body: JSON.stringify({ chat, stage }) });

it("shares just a guide checkpoint with the owner's paired browser and separates other accounts and profiles", async () => {
	const origin = "https://phone.example.test";
	const {
		call,
		live: { runtime, db, phonePort },
	} = await start({ phone: { origin, port: 0 } });
	const first = await runtime.createChannel({ agentId: profile, opening: "Keep my conversation private" });
	const second = await runtime.createChannel({ agentId: profile });
	const other = await db.createProfile({ name: "Writer" });
	const host = async () => (await call(endpoint())).json();
	expect(await host()).toEqual({ progress: null });
	expect((await call(endpoint(), put(first.id, "review"))).status).toBe(200);
	expect((await call(endpoint(other.id), put(first.id, "review"))).status).toBe(404);
	expect(await (await call(endpoint(other.id))).json()).toEqual({ progress: null });
	expect((await call(endpoint(), put(first.id, "no-step"))).status).toBe(400);
	expect((await call(endpoint(), { method: "POST" })).status).toBe(405);
	const phone = `http://127.0.0.1:${phonePort}`;
	const { code } = await (await call("/api/devices/pair", { method: "POST" })).json();
	const paired = await fetch(`${phone}/pair`, {
		method: "POST",
		headers: { origin },
		body: new URLSearchParams({ name: "Reader", code }),
		redirect: "manual",
	});
	const cookie = expectPresent(paired.headers.get("set-cookie")?.split(";")[0]);
	const send = (init: RequestInit = {}) => fetch(phone + endpoint(), { ...init, headers: { cookie, origin } });
	const saved = async () => (await send()).json();
	expect(await saved()).toEqual({ progress: { chat: first.id, stage: "review" } });
	expect((await send(put(first.id, "history"))).status).toBe(200);
	expect(await host()).toEqual({ progress: { chat: first.id, stage: "history" } });
	await call(endpoint(), put(first.id, "edit"));
	expect(await saved()).toEqual({ progress: { chat: first.id, stage: "history" } });
	await call(endpoint(), put(second.id, "review"));
	await send(put(first.id, "review"));
	expect(await host()).toEqual({ progress: { chat: second.id, stage: "review" } });
	await send(put(first.id, "done"));
	await send(put(first.id, "return"));
	expect(await host()).toEqual({ progress: { chat: second.id, stage: "review" } });
	await db.sqlite.run(
		"INSERT INTO tome_app_workspace_owners(id,name,workspace,created_at) VALUES('other','Writer','shared','today')",
	);
	await db.sqlite.run("UPDATE tome_app_devices SET owner_id='other'");
	expect(await saved()).toEqual({ progress: null });
	await send(put(first.id, "review"));
	expect(await saved()).toEqual({ progress: { chat: first.id, stage: "review" } });
	await call(endpoint(), put(second.id, "done"));
	expect(await host()).toEqual({ progress: null });
	expect(await saved()).toEqual({ progress: { chat: first.id, stage: "review" } });
	await runtime.deleteChannel(first.id);
	expect(await saved()).toEqual({ progress: null });
});
