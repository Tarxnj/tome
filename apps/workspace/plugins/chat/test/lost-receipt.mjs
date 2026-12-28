import assert from "node:assert/strict";

// An upstream proxy can report a failure before the host finishes accepting a request.
// Let that response reach the editor before the socket confirms the queued input.
export async function loseQueueReceipt(page, url, send, error = "Queue acknowledgement lost.") {
	const path = `${url}/messages`;
	const submitted = Promise.withResolvers();
	const forwarded = page.waitForRequest(path);
	await page.route(
		path,
		async (route) => {
			await submitted.promise;
			await route.fulfill({ status: 503, json: { error } });
		},
		{ times: 1 },
	);
	try {
		await send();
	} finally {
		submitted.resolve();
	}
	await page.getByText(error, { exact: true }).waitFor();
	assert.ok((await page.request.fetch(await forwarded)).ok());
}
