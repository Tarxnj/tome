import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createTomeServer } from "../../../../src/http/http-server.ts";
import { widgetActions } from "../../server/widget-actions.ts";

const { origin, dataDir, channel, file, url, session } = JSON.parse(readFileSync(0, "utf8"));
const host = await createTomeServer({ port: 0, dataDir, devMode: true, phone: { port: 0, origin, sharing: true } });
let pending;
try {
	const invitation = new URL(url);
	const phone = `http://127.0.0.1:${host.phonePort}`;
	const api = `${phone}/api`;
	const joined = await fetch(`${api}${invitation.pathname}/join`, {
		method: "POST",
		headers: { origin },
		body: JSON.stringify({ token: invitation.hash.slice(1) }),
	});
	assert.equal(joined.status, 200);
	const cookie = joined.headers.get("set-cookie")?.split(";")[0];
	assert.ok(cookie);
	const guest = api + ((await joined.json()).path ?? invitation.pathname);
	const access = await fetch(`${guest}/management`, { headers: { origin, cookie } });
	assert.equal(access.status, 200);
	const route = `/api/attachments/${file}/widget/actions`;
	const post = async (packet) => {
		const response = await fetch(host.url + route, {
			method: "POST",
			headers: { "x-tome-token": host.token },
			body: JSON.stringify({ session, ...packet }),
		});
		assert.equal(response.status, 200);
		return response.json();
	};
	await post({ action: "enable", actions: [{ name: "seats", input: "null", output: "number" }] });
	const { request } = widgetActions(host.db);
	const input = { channel, conversation: (await host.db.getChannel(channel)).runtimeConversationId };
	const signal = AbortSignal.timeout(8000);
	const [{ widget }] = JSON.parse(await request(input, signal));
	pending = assert.rejects(
		request({ ...input, request: { widget, revision: 0, edits: '[["set",["seats"],4]]' } }, signal),
		/no longer available/,
	);
	let review;
	do {
		await delay(20, undefined, { signal });
		review = (await post({ action: "poll" })).request;
	} while (!review);
	assert.equal(review.review, "changes");
	const attempt = await fetch(phone + route, {
		method: "POST",
		headers: { origin, cookie },
		body: JSON.stringify({ session, id: review.id, action: "run" }),
	});
	assert.equal(attempt.status, 401);
	assert.equal((await post({ action: "poll" })).request.id, review.id);
	process.stdout.write(review.id);
} finally {
	await host.close();
	await pending;
}
