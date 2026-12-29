import { useId } from "react";
import { ENDPOINT_APIS, type EndpointApi, type EndpointModel } from "@tome/shared";
import { Input } from "@/components/ui/primitives";
import { useLabels } from "@/lib/language";

const formats: Record<EndpointApi, string> = {
	"openai-completions": "OpenAI Chat Completions",
	"openai-responses": "OpenAI Responses",
	"anthropic-messages": "Anthropic Messages",
	"google-generative-ai": "Google Gemini",
	"mistral-conversations": "Mistral Chat Completions",
};

export const selectClass =
	"block w-full truncate rounded-md border border-input bg-card px-2 h-9 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50";

export function FormatPicker({ value, onChange }: { value: EndpointApi; onChange: (format: EndpointApi) => void }) {
	const t = useLabels();
	return (
		<label className="block space-y-1.5 text-xs font-medium">
			<span>{t("API format")}</span>
			<select
				className={selectClass}
				value={value}
				onChange={(e) => {
					const next = ENDPOINT_APIS.find((item) => item === e.target.value);
					if (next) onChange(next);
				}}
			>
				{ENDPOINT_APIS.map((item) => (
					<option key={item} value={item}>
						{formats[item]}
					</option>
				))}
			</select>
		</label>
	);
}

export function readModel(data: FormData, id: string, api: EndpointApi): EndpointModel {
	const name = data.get("displayName")?.toString().trim();
	return {
		id,
		api,
		...(name && { name }),
		contextWindow: Number(data.get("contextWindow")),
		maxTokens: Number(data.get("maxTokens")),
		vision: data.has("vision"),
		reasoning: data.has("reasoning"),
		cost: {
			input: Number(data.get("input")),
			output: Number(data.get("output")),
			cacheRead: Number(data.get("cacheRead")),
			cacheWrite: Number(data.get("cacheWrite")),
		},
	};
}

export function ModelSettings({ model }: { model: EndpointModel }) {
	const t = useLabels();
	const formId = useId();
	function numeric(name: string, label: string, value: number, price = false) {
		return (
			<label htmlFor={`${formId}-${name}`} className="min-w-0 space-y-1.5">
				<span>{label}</span>
				<Input
					id={`${formId}-${name}`}
					className="block tabular-nums"
					name={name}
					type="number"
					inputMode={price ? "decimal" : "numeric"}
					min={price ? 0 : 1}
					max={Number.MAX_SAFE_INTEGER}
					step={price ? "any" : 1}
					defaultValue={value}
					required
				/>
			</label>
		);
	}
	return (
		<div className="space-y-3 text-xs font-medium">
			<label htmlFor={`${formId}-name`} className="block space-y-1.5">
				<span>{t("Display name")}</span>
				<Input
					id={`${formId}-name`}
					className="block"
					name="displayName"
					defaultValue={model.name}
					placeholder={model.id}
					maxLength={120}
				/>
			</label>
			<div className="grid grid-cols-2 gap-3">
				{numeric("contextWindow", t("Context window"), model.contextWindow)}
				{numeric("maxTokens", t("Max output"), model.maxTokens)}
			</div>
			<div className="flex flex-wrap gap-x-6">
				<label className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
					<input
						className="size-4 accent-foreground"
						type="checkbox"
						name="vision"
						defaultChecked={model.vision}
					/>
					{t("Image input")}
				</label>
				<label className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
					<input
						className="size-4 accent-foreground"
						type="checkbox"
						name="reasoning"
						defaultChecked={model.reasoning}
					/>
					{t("Reasoning")}
				</label>
			</div>
			<fieldset className="border-t border-border pt-3">
				<legend className="pe-2 text-muted-foreground">{t("USD per million tokens")}</legend>
				<div className="grid grid-cols-2 gap-3">
					{numeric("input", t("Input"), model.cost.input, true)}
					{numeric("output", t("Output"), model.cost.output, true)}
					{numeric("cacheRead", t("Cache read"), model.cost.cacheRead, true)}
					{numeric("cacheWrite", t("Cache write"), model.cost.cacheWrite, true)}
				</div>
			</fieldset>
		</div>
	);
}
