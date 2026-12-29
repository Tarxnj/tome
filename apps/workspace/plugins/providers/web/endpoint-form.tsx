import { type ReactNode, useId, useState } from "react";
import {
	type ProviderCatalogEntry,
	type CatalogueConnection,
	type ModelCatalogue,
	type EndpointApi,
	endpointDefaults,
} from "@tome/shared";
import { HugeiconsIcon } from "@hugeicons/react";
import { RefreshIcon } from "@hugeicons/core-free-icons";
import { useLabels } from "@/lib/language";
import { Input, Button } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { FormatPicker, ModelSettings, readModel, selectClass } from "./model-settings";

type Actions = {
	saving: boolean;
	save: (request: () => Promise<ModelCatalogue>) => Promise<void>;
	footer: (value: string, label: string) => ReactNode;
};

export function EditModels({ connection, saving, save, footer }: { connection: CatalogueConnection } & Actions) {
	const t = useLabels();
	const formId = useId();
	const [selected, setSelected] = useState(connection.defaultModel ?? connection.models[0]?.id ?? "");
	const [newId, setNewId] = useState("");
	const [changed, setChanged] = useState(false);
	const id = selected || newId.trim();
	const option = connection.models.find((item) => item.id === selected);
	const duplicate = !selected && connection.models.some((item) => item.id === id);
	const model = option?.endpoint
		? {
				...option.endpoint,
				id,
				contextWindow: option.contextWindow,
				reasoning: option.reasoning,
				vision: option.vision,
			}
		: endpointDefaults(id);
	const [format, setFormat] = useState(model.api);
	const version = connection.endpointVersion;
	return (
		<form
			className="space-y-4"
			onSubmit={(e) => {
				e.preventDefault();
				if (saving || duplicate || !id || !version) return;
				const input = readModel(new FormData(e.currentTarget), id, format);
				void save(() => api.saveEndpointModel({ id: connection.id, version, model: input }));
			}}
		>
			<fieldset className="min-w-0 space-y-3" disabled={saving}>
				<label className="block space-y-1.5 text-xs font-medium">
					<span>{t("Model")}</span>
					<select
						disabled={changed}
						className={selectClass}
						value={selected}
						onChange={(e) => {
							const next = e.target.value;
							setSelected(next);
							setFormat(connection.models.find((item) => item.id === next)?.endpoint?.api ?? format);
						}}
					>
						{connection.models.map((item) => (
							<option key={item.id} value={item.id}>
								{item.id}
							</option>
						))}
						<option value="">{t("Add a model")}</option>
					</select>
				</label>
				{changed && (
					<p className="text-xs text-muted-foreground">{t("Save or cancel your changes to switch models.")}</p>
				)}
				{!selected && (
					<label htmlFor={`${formId}-new-model-id`} className="block space-y-1.5 text-xs font-medium">
						<span>{t("Model ID")}</span>
						<Input
							id={`${formId}-new-model-id`}
							className="block"
							required
							aria-invalid={duplicate}
							value={newId}
							onChange={(e) => setNewId(e.target.value)}
						/>
					</label>
				)}
				{duplicate && (
					<p role="alert" className="text-xs text-destructive">
						{t("Choose this model from the list to edit it.")}
					</p>
				)}
				<fieldset className="min-w-0 space-y-3" key={selected} onChange={() => setChanged(true)}>
					<FormatPicker value={format} onChange={setFormat} />
					<ModelSettings model={model} />
				</fieldset>
			</fieldset>
			{footer(duplicate ? "" : id, saving ? t("Saving…") : t("Save model"))}
		</form>
	);
}

export function EndpointSetup({
	entry,
	saving,
	save,
	footer,
	discovering,
	reset,
	discover,
}: Actions & {
	entry: ProviderCatalogEntry;
	discovering: boolean;
	reset: () => void;
	discover: (url: string, key: string, format: EndpointApi, done: (models: string[]) => void) => Promise<void>;
}) {
	const t = useLabels();
	const formId = useId();
	const [name, setName] = useState(entry.name);
	const [format, setFormat] = useState<EndpointApi>("openai-completions");
	const [url, setUrl] = useState(entry.endpointPreset?.baseUrl ?? "");
	const [key, setKey] = useState("");
	const [chosen, setChosen] = useState<string>();
	const [listed, setListed] = useState<string[]>([]);
	const id = chosen ?? listed[0] ?? entry.defaultModel ?? "";

	function resetList() {
		reset();
		setListed([]);
	}
	function listModels() {
		if (!url.trim() || discovering || saving) return;
		void discover(url.trim(), key.trim(), format, (models) => {
			setListed(models);
			setChosen((current) => (current?.trim() ? current : undefined));
		});
	}
	return (
		<form
			className="space-y-4"
			onSubmit={(e) => {
				e.preventDefault();
				if (saving || discovering || !url.trim()) return;
				const defaultModel = id.trim() || listed[0] || "";
				const models = id.trim()
					? [
							readModel(new FormData(e.currentTarget), id.trim(), format),
							...listed.filter((item) => item !== id.trim()),
						]
					: listed;
				void save(() =>
					api.saveEndpoint({
						id: entry.id,
						name: name.trim() || entry.name,
						baseUrl: url.trim(),
						...(key.trim() && { apiKey: key.trim() }),
						api: format,
						defaultModel,
						...(models.length && { models }),
					}),
				);
			}}
		>
			<fieldset className="min-w-0 space-y-3" disabled={saving}>
				<label htmlFor={`${formId}-name`} className="block space-y-1.5 text-xs font-medium">
					<span>{t("Name")}</span>
					<Input
						id={`${formId}-name`}
						className="block"
						maxLength={80}
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
				</label>
				<FormatPicker
					value={format}
					onChange={(next) => {
						resetList();
						setFormat(next);
					}}
				/>
				<div className="space-y-1.5">
					<label htmlFor={`${formId}-base-url`} className="text-xs font-medium">
						{t("Base URL")}
					</label>
					<div className="flex flex-wrap justify-end gap-2">
						<Input
							className="min-w-0 flex-[1_1_14rem]"
							id={`${formId}-base-url`}
							disabled={saving}
							value={url}
							onChange={(e) => {
								resetList();
								setUrl(e.target.value);
								setKey("");
							}}
							placeholder="http://127.0.0.1:11434/v1"
						/>
						<Button disabled={discovering || saving || !url.trim()} onClick={listModels} variant="outline">
							<HugeiconsIcon icon={RefreshIcon} size={14} />
							<span>{discovering ? t("Checking…") : t("Discover")}</span>
						</Button>
					</div>
				</div>
				<label htmlFor={`${formId}-api-key-optional`} className="block space-y-1.5 text-xs font-medium">
					<span>{t("API key (optional)")}</span>
					<Input
						id={`${formId}-api-key-optional`}
						className="block"
						disabled={saving}
						type="password"
						autoComplete="off"
						value={key}
						onChange={(e) => {
							resetList();
							setKey(e.target.value);
						}}
						placeholder={t("Leave blank for local Ollama / LM Studio")}
					/>
				</label>
				<label htmlFor={`${formId}-default-model-id`} className="block space-y-1.5 text-xs font-medium">
					<span>{t("Default model ID")}</span>
					<Input
						className="block"
						id={`${formId}-default-model-id`}
						disabled={saving}
						value={id}
						onChange={(e) => setChosen(e.target.value)}
						placeholder={t("e.g. llama3.2, qwen2.5-coder, deepseek-r1")}
					/>
				</label>
				{listed.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{listed.slice(0, 10).map((m) => (
							<button
								type="button"
								key={m}
								aria-pressed={id === m}
								className="min-h-7 max-w-full wrap-anywhere rounded-md border border-border bg-secondary px-2 py-0.5 text-start text-xs text-foreground hover:border-ring aria-pressed:border-foreground cursor-pointer pointer-coarse:min-h-11"
								onClick={() => setChosen(m)}
							>
								{m}
							</button>
						))}
					</div>
				)}
				{id.trim() && (
					<details className="group border-t border-border">
						<summary className="cursor-pointer pt-3 text-sm group-open:mb-3">{t("Model settings")}</summary>
						<ModelSettings key={id} model={endpointDefaults(id, format)} />
					</details>
				)}
			</fieldset>
			{footer(url, saving ? t("Connecting…") : t("Save endpoint"))}
		</form>
	);
}
