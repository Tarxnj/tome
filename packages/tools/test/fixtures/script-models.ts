import type { ClassifierModel, ImageModel } from "@tome/ai";

const base = {
	provider: "mock-models",
	baseUrl: "https://mock.invalid",
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
export const classifierModel: ClassifierModel<"test-cls"> = {
	...base,
	type: "classifier",
	api: "test-cls",
	id: "cls-1",
	name: "Classifier",
	input: ["text"],
	contextWindow: 4096,
};
export const imageModel: ImageModel<"test-img"> = {
	...base,
	type: "image",
	api: "test-img",
	id: "img-1",
	name: "Painter",
	input: ["text"],
	output: ["image"],
	cost: { ...base.cost, imageOutput: 0 },
};
