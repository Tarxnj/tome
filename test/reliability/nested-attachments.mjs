import { collect, checkReleased } from "./garbage-collection.mjs";
import { CodemodeSandbox } from "@tome/codemode";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const sandbox = new CodemodeSandbox();
const refs = [];
const bytes = 192 * 1024;
const hash = (payload) => createHash("sha256").update(payload).digest("hex");
const sample = (i) => Buffer.alloc(bytes, `${String(i)}.`).toString("base64");
sandbox.registerTool({
	name: "sample",
	description: "Generate a synthetic binary attachment",
	execute(i) {
		const obj = { type: "image", mimeType: "image/png", data: sample(i) };
		refs.push(new WeakRef(obj));
		return obj;
	},
});
sandbox.registerTool({
	name: "digest",
	description: "Return the digest of the attachment",
	execute(item) {
		assert.equal(item.type, "image");
		assert.equal(item.mimeType, "image/png");
		return hash(item.data);
	},
});
async function batch(i) {
	const result = await sandbox.execute(
		"const values=[];for(let j=0;j<4;j++)values.push(await tools.digest(await tools.sample(" +
			4 * i +
			"+j)));return values;",
	);
	if (!result.ok) throw new Error(JSON.stringify(result.error));
	assert.deepEqual(
		result.value,
		[0, 1, 2, 3].map((j) => hash(sample(4 * i + j))),
	);
	assert.equal(result.calls.length, 8);
}
try {
	await batch(0);
	const base = await collect();
	refs.length = 0;
	for (let i = 1; i <= 40; i++) {
		await batch(i);
		if (i % 8) continue;
		const stats = await collect();
		checkReleased(refs);
		console.log(
			JSON.stringify({
				attachments: i * 4,
				base64MiB: (i * 4 * bytes * 4) / 3 / 1048576,
				heapDeltaKiB: Math.round((stats.heapUsed - base.heapUsed) / 1024),
				rssMiB: Math.round(stats.rss / 1048576),
			}),
		);
	}
} finally {
	await sandbox.close();
}
