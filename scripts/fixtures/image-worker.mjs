import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import { DEFAULT_IMAGE_LIMITS, exifOrientation, fromBase64, imageDimensions } from "@tome/images";
import { createNodePhotonImages } from "@tome/images/node";

const inline = await createNodePhotonImages({ worker: false });
const { PhotonImage } = createRequire(import.meta.resolve("@tome/images"))("@silvia-odwyer/photon/photon_rs.js");
const original = new PhotonImage(new Uint8Array(64 * 32 * 4).fill(255), 64, 32);
const jpeg = original.get_bytes_jpeg(85);
original.free();
const portrait = Buffer.concat([
	jpeg.subarray(0, 2),
	Buffer.from("ffe1002245786966000049492a0008000000010012010300010000000600000000000000", "hex"),
	jpeg.subarray(2),
]);
const limits = { maxWidth: 32, maxHeight: 32, maxBytes: 2048 };
const mime = "image/jpeg";
assert.equal(exifOrientation(portrait), 6);
const expected = await inline.prepare(portrait, mime, limits);
const images = await createNodePhotonImages({ idleMs: 10 });
const exits = [];
let preparedInWorker = 0;
function trackWorker(worker) {
	exits.push(once(worker, "exit"));
	worker.on("message", (reply) => {
		if (reply.kind === "prepared") preparedInWorker++;
	});
}
process.on("worker", trackWorker);
const abort = new AbortController();
const pending = images.prepare(portrait, mime, limits, abort.signal);
abort.abort(new Error("Cancel this image"));
await assert.rejects(pending, (error) => error === abort.signal.reason);
const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAP8FAAH/+lyI0QAAAABJRU5ErkJggg==";
const image = await images.prepare(fromBase64(pixel), "image/png", DEFAULT_IMAGE_LIMITS);
assert.equal(image?.data, pixel);
const prepared = await images.prepare(portrait, mime, limits);
assert.deepEqual(prepared, expected);
assert.ok(prepared && prepared.data.length <= limits.maxBytes);
assert.deepEqual(imageDimensions(fromBase64(prepared.data), prepared.mimeType), { width: 16, height: 32 });
process.off("worker", trackWorker);
assert.equal(preparedInWorker, 2, "Installed images package fell back to inline processing");
assert.equal(exits.length, 2);
const deadline = setTimeout(() => {
	throw new Error("Image worker did not exit");
}, 10000);
try {
	await Promise.all(exits);
} finally {
	clearTimeout(deadline);
}
console.log("A fresh image worker rotated the camera image and fit the encoded size limit after cancellation.");
