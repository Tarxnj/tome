import { defineExtension, type Extension } from "@tome/agent";
import {
	fitImage,
	fitImages,
	imageLimits,
	type FittedImage,
	type FittedImages,
	type ImageProcessor,
} from "@tome/images";

export { fitImage, fitImages, type FittedImage, type FittedImages };

export function createFitImagesExtension(processor: ImageProcessor): Extension {
	return defineExtension({
		name: "fit-images",
		hooks: {
			async afterTool(call, result, api, context) {
				if (call.parent !== undefined || !result.output?.some((block) => block.type === "image")) return undefined;
				const agent = await api.agent(context);
				const selected = agent.model;
				const model = selected && api.models.getModel(selected.provider, selected.modelId);
				const fitted = await fitImages(result.output, imageLimits(model), processor, context.abortSignal);
				if (fitted.kind === "unchanged") return undefined;
				if (!fitted.notes.length) return { ...result, output: fitted.content };
				return {
					...result,
					output: fitted.content,
					diagnostics: [
						...(result.diagnostics ?? []),
						{ severity: "info", code: "image", message: fitted.notes.join(" ") },
					],
				};
			},
		},
	});
}
