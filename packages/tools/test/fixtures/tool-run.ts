import type { EntryRecord } from "@tome/agent";
import { createModels, fauxProvider } from "@tome/ai";

export function scriptedProvider() {
	const scripted = fauxProvider();
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	return { scripted, models, selected: { provider: model.provider, modelId: model.id } };
}

export function resultText(entry: EntryRecord): string {
	return (entry.model ?? [])
		.flatMap((message) =>
			message.role === "toolResult"
				? message.content.flatMap((part) => (part.type === "text" ? [part.text] : []))
				: [],
		)
		.join("\n");
}
