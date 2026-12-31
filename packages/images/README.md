# `@tome/images`

`@tome/images` detects image MIME types, reads image dimensions and EXIF orientation, and resizes images to model input limits with Photon WebAssembly on Node.js or Cloudflare Workers. It has no dependency on `@tome/agent`.

For a file or remote reader, pass its size and a range reader to `detectSupportedImageMimeTypeOf()`. A short read can return part of a header. tome requests the remaining bytes within the stated file size until the header is complete or the reader returns an empty array. The scan skips animated PNGs. `imageDimensions()` reads PNG, JPEG, GIF, WebP and BMP headers. For JPEG and WebP images, `exifOrientation()` returns 1 (no rotation) when the orientation tag is missing or malformed.

The image entry points use `@tome/ai/types` so Workers projects can compile them with their native globals.

Use a tome workspace or local release tarballs. Node entry points require Node.js `>=22.19.0 <26 || >=26.15.1`. `@tome/ai` and `@silvia-odwyer/photon` are regular dependencies, not optional installs. The root entry contains format helpers and processor contracts. Select `/node` or `/cloudflare` to load Photon for that host.

## Exports

| Entry point               | Contents                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@tome/images`            | `detectSupportedImageMimeType`, `detectSupportedImageMimeTypeOf`, `imageDimensions`, `exifOrientation`, `fitImage`, `fitImages`, `createPhotonImages`, `DEFAULT_IMAGE_LIMITS`, `imageLimits`, `preparedNotes`, `toBase64`, `fromBase64`, `base64Length`, `INLINE_IMAGE_TYPES`, `ImageLimits`, `ImageProcessor`, `PreparedImage`, `FittedImage`, `FittedImages` |
| `@tome/images/node`       | `createNodePhotonImages`, `NodePhotonImagesOptions` (uses a Node worker thread with idle shutdown and inline fallback)                                                                                                                                                                                                                                         |
| `@tome/images/cloudflare` | `createCloudflarePhotonImages` (loads the bundled Photon WebAssembly module on Cloudflare Workers)                                                                                                                                                                                                                                                             |

## Usage

```ts
import { DEFAULT_IMAGE_LIMITS, fitImage, fromBase64 } from "@tome/images";
import { createNodePhotonImages } from "@tome/images/node";

const pngBytes = fromBase64(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
);
const processor = await createNodePhotonImages({ worker: false });
const fitted = await fitImage(pngBytes, "image/png", DEFAULT_IMAGE_LIMITS, processor);
if (fitted.kind === "fitted") {
	console.log(fitted.image.mimeType, fitted.notes);
} else {
	console.log(fitted.note);
}
```

To resize tool output images inside an `@tome/agent` runtime automatically, pair `createNodePhotonImages()` with `createFitImagesExtension()` from `@tome/tools/images`.

## Limits and processor lifetime

`imageLimits(model)` uses the model's resize limits, falling back to 2,000 by 2,000 pixels and 4.5 MiB after base64 encoding. When Photon needs to encode a JPEG, it starts at `jpegQuality` (1 to 100, default 80) and can reduce quality to meet the byte limit. A supported image that already fits and needs no rotation keeps its original bytes.

`fitImage()` returns a `kind: "omitted"` note when preparation fails or the processor cannot produce an acceptable image. `fitImages()` returns `kind: "unchanged"` when all content can be reused, or `kind: "fitted"` with replacement content and notes. Handle those variants before reading an image or content field. If a custom processor rejects with an unreadable error, `fitImages()` omits the failed image and keeps the surrounding content.

Pass an optional `AbortSignal` as the last argument of `fitImage()`, `fitImages()` or `ImageProcessor.prepare()`. Cancellation rejects the operation with the signal’s reason and stops the batch before another image is processed. A cancelled request releases its place in the Node worker. Other callers can finish, and the worker stops when its last outstanding request is cancelled. Inline processing checks cancellation before decoding. It cannot interrupt a synchronous WebAssembly call. A custom processor must observe the signal itself to interrupt work in progress.

The Node factory uses worker threads by default and shuts an idle worker down after `idleMs`, which defaults to 30,000 milliseconds. It creates a new worker for later work and falls back to inline processing if worker startup is unavailable. Only the image worker's ready message confirms startup. Other notifications, such as Node file watch events, leave pending images alone. `worker: false` processes inline and can block the calling thread. `ImageProcessor` has no `close()` method.

The Cloudflare entry imports a bundled WASM module and needs a Worker bundler that supports that asset. It cannot be imported as an ordinary Node module. For another host, pass a compatible module or bytes to `createPhotonImages()` or implement `ImageProcessor`.

Resizing notes give the coordinate scale for each axis. tome uses extra precision when rounding to two decimals would shift the far edge by a pixel.

If an image disappears, inspect the omitted note and the selected limits. MIME detection checks the bytes before the supplied MIME label. The tarball includes exact [fitting result types](dist/fit.d.ts), [processor contracts](dist/processor.d.ts), and [Node options](dist/node.d.ts).

See the [public API by import path](../../docs/api/images/README.md) for all supported entries and signatures.
