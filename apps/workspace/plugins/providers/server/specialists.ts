import type { Models, Provider } from "@tome/ai";

type Model = ReturnType<Models["getAllModels"]>[number];

// Both discovery and invocation need the capability in the model AND in its provider.
export function supportsSpecialist(provider: Provider | undefined, model: Model) {
	if (model.type === "image") return !!provider?.generateImages && model.output.includes("image");
	return model.type === "classifier" && !!provider?.classify;
}
