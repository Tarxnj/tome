import type { Api, ImageContent, Model, TextContent } from "@tome/ai";
import type {
	ImageContent as PortableImageContent,
	Model as PortableModel,
	TextContent as PortableTextContent,
} from "@tome/ai/types";
import { fitImages, imageLimits, type ImageProcessor } from "../src/index.ts";

declare module "@tome/ai" {
	interface Model<A extends Api> {
		readonly imageContractExtension?: { readonly api: A };
	}
	interface ImageContent {
		readonly imageContractExtension?: "image";
	}
	interface TextContent {
		readonly imageContractExtension?: "text";
	}
}

const model: Model<"openai-completions"> = {
	id: "image-contract",
	name: "Image contract",
	api: "openai-completions",
	provider: "fixture",
	baseUrl: "https://fixture.invalid",
	input: ["text", "image"],
	reasoning: false,
	contextWindow: 200,
	maxTokens: 20,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	inputLimits: { images: { resize: { maxWidth: 10, maxHeight: 5, maxBytes: 1024 } } },
	imageContractExtension: { api: "openai-completions" },
};
const portableModel: PortableModel<"openai-completions"> = model;
imageLimits(model);
imageLimits({ ...model, imageContractExtension: { api: "openai-completions" } });
const modelExtension: "openai-completions" | undefined = portableModel.imageContractExtension?.api;

const text: TextContent = { type: "text", text: "caption", imageContractExtension: "text" };
const image: ImageContent = { type: "image", data: "AA==", mimeType: "image/png", imageContractExtension: "image" };
const portableText: PortableTextContent = text;
const portableImage: PortableImageContent = image;
declare const processor: ImageProcessor;
fitImages([text, image], imageLimits(model), processor);
fitImages(
	[
		{ type: "text", text: "caption", imageContractExtension: "text" },
		{ type: "image", data: "AA==", mimeType: "image/png", imageContractExtension: "image" },
	],
	imageLimits(model),
	processor,
);
const textExtension: "text" | undefined = portableText.imageContractExtension;
const imageExtension: "image" | undefined = portableImage.imageContractExtension;
// @ts-expect-error A model still requires its full public contract.
imageLimits({ inputLimits: model.inputLimits });
// @ts-expect-error Image content still requires a MIME type.
fitImages([{ type: "image", data: "AA==" }], imageLimits(model), processor);
void [modelExtension, textExtension, imageExtension];
