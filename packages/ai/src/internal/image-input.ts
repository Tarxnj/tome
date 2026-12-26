import type { ImageApi, ImageModel, ImagesContext } from "../types.ts";
import { ModelsError } from "../utils/models-error.ts";

export function assertImageInputSupported(model: ImageModel<ImageApi>, context: ImagesContext): void {
	if (context.input.some((block) => block.type === "image") && !model.input.includes("image"))
		throw new ModelsError("provider", `Model ${model.provider}/${model.id} does not support image input`);
}
