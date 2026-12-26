import wasm from "@silvia-odwyer/photon/photon_rs_bg.wasm";
import type { ImageProcessor } from "./processor.ts";
import { createPhotonImages } from "./photon.ts";

export function createCloudflarePhotonImages(): ImageProcessor {
	return createPhotonImages(wasm);
}
