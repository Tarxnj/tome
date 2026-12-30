import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { Popover } from "@base-ui/react/popover";
import { isCompositionKey, type ModelCatalogue, type ModelOption, type ThinkingLevel } from "@tome/shared";
import {
	Add01Icon,
	ArrowDown01Icon,
	Cancel01Icon,
	EyeIcon,
	Search01Icon,
	SparklesIcon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/class-names";
import { ProviderMark } from "./brand-marks";
import { ThinkingLevelMenu } from "./thinking-level";
import { modelSelection } from "../model-selection";

export type ModelChoice = { provider: string; modelId: string; thinkingLevel: ThinkingLevel };

export type ModelPickerProps = {
	triggerRef?: React.Ref<HTMLButtonElement>;
	catalogue: ModelCatalogue;
	providerId: string | null;
	modelId: string | null;
	thinkingLevel: ThinkingLevel | null;
	onChange: (next: ModelChoice) => void;
	onManageProviders: () => void;
};
export const ModelPicker = workspaceControl("ModelPicker", StandardModelPicker);

function StandardModelPicker({
	triggerRef,
	catalogue,
	providerId,
	modelId,
	thinkingLevel,
	onChange,
	onManageProviders,
}: ModelPickerProps) {
	const t = useLabels();

	const searchInput = useRef<HTMLInputElement>(null);
	const results = useRef<HTMLDivElement>(null);
	const listId = useId();
	const [open, setOpen] = useState(false);
	const close = useRef<HTMLButtonElement>(null);
	const [query, setQuery] = useState("");
	const {
		provider: activeProviderId,
		connection: activeConnection,
		model: activeModel,
	} = modelSelection(catalogue, providerId, modelId);
	const [selectedRail, setSelectedRail] = useState<string | null>(activeProviderId);

	useEffect(() => {
		if (open) {
			setSelectedRail(activeProviderId);
			setQuery("");
		}
	}, [open, activeProviderId]);

	const connections = useMemo(
		() => catalogue.connections.filter((c) => c.models.length > 0 || !c.ready),
		[catalogue.connections],
	);
	const railConnection = connections.find((c) => c.id === selectedRail) ?? connections[0];

	const search = query.trim().toLowerCase();
	const filteredModels = useMemo(() => {
		if (!railConnection) return [];
		const providers = search
			? [railConnection, ...connections.filter((entry) => entry !== railConnection)]
			: [railConnection];
		return providers.flatMap((connection) =>
			connection.models
				.filter(
					(model) =>
						!search ||
						[model.label, model.id, model.note, connection.label].some((text) =>
							text?.toLowerCase().includes(search),
						),
				)
				.map((model) => ({ connection, model })),
		);
	}, [connections, railConnection, search]);

	function navigate(event: KeyboardEvent<HTMLInputElement | HTMLButtonElement>) {
		if (isCompositionKey(event.nativeEvent)) return;
		if (event.altKey || event.metaKey || event.ctrlKey) return;
		const input = event.currentTarget === searchInput.current;
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && !(input && event.key === "Enter")) return;
		event.preventDefault();
		const buttons = results.current?.querySelectorAll<HTMLElement>("button:enabled");
		if (!buttons?.length) return;
		if (event.key === "Enter") {
			if (search && buttons.length === 1) buttons[0]?.click();
			else buttons[0]?.focus();
			return;
		}
		const forward = event.key === "ArrowDown";
		const index = Array.from(buttons).indexOf(event.currentTarget);
		const next = input ? (forward ? 0 : buttons.length - 1) : index + (forward ? 1 : -1);
		(buttons[next] ?? searchInput.current)?.focus();
	}

	if (connections.length === 0) {
		return (
			<button
				className="inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-border px-3 text-xs font-medium text-muted-foreground hover:border-foreground/30 hover:text-foreground transition-colors cursor-pointer"
				onClick={onManageProviders}
				type="button"
			>
				<HugeiconsIcon icon={Add01Icon} size={13} />
				<span>{t("Connect AI provider")}</span>
			</button>
		);
	}

	const rawEffort = thinkingLevel || catalogue.defaultThinking || "medium";
	function effortFor(model: ModelOption): ThinkingLevel {
		if (!model.reasoning) return "off";
		if (model.efforts.includes(rawEffort)) return rawEffort;
		return model.defaultEffort ?? model.efforts[0] ?? "medium";
	}
	const pickModel = (model: ModelOption, effort = effortFor(model)) => {
		onChange({
			provider: model.provider,
			modelId: model.id,
			thinkingLevel: effort,
		});
		setOpen(false);
	};

	return (
		<>
			<Popover.Root modal onOpenChange={setOpen} open={open}>
				<Popover.Trigger
					ref={triggerRef}
					aria-label={
						activeModel ? t("Choose model, currently {model}", { model: activeModel.label }) : t("Choose model")
					}
					className="inline-flex h-9 max-sm:h-10 max-w-[10rem] min-w-0 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[28rem]:max-w-[220px]"
					type="button"
				>
					<ProviderMark
						className="hidden @min-[23rem]:inline-flex"
						mark={activeConnection?.mark ?? activeConnection?.provider}
						size={15}
						hideFallback
					/>
					<span className="truncate">{activeModel?.label ?? t("Select model")}</span>
					<HugeiconsIcon className="shrink-0 opacity-60" icon={ArrowDown01Icon} size={13} />
				</Popover.Trigger>

				<Popover.Portal>
					<Popover.Positioner align="start" collisionPadding={16} className="z-50" side="top" sideOffset={8}>
						<Popover.Popup
							aria-label={t("Choose model")}
							aria-modal="true"
							initialFocus={(kind) => (kind === "touch" ? close.current : searchInput.current)}
							className="w-[460px] max-w-[calc(100vw-2rem)] max-h-[min(70dvh,var(--available-height))] overflow-y-auto overflow-x-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl outline-none"
						>
							<div className="grid min-w-0 grid-cols-1 sm:grid-cols-[minmax(98px,32%)_minmax(0,1fr)]">
								<div className="flex min-w-0 items-center border-b border-border bg-secondary/40 p-1.5 sm:items-stretch sm:border-b-0 sm:border-e sm:flex-col">
									<div className="min-w-0 flex-1 max-sm:flex max-sm:gap-1 max-sm:overflow-x-auto sm:space-y-0.5 sm:overflow-y-auto sm:max-h-[280px]">
										{connections.map((conn) => {
											const isSelected = conn.id === railConnection?.id;
											return (
												<button
													className={cn(
														"flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start max-sm:min-h-10 max-sm:w-auto max-sm:shrink-0 max-sm:max-w-full text-xs font-medium transition-colors cursor-pointer",
														isSelected
															? "bg-card text-foreground shadow-2xs"
															: "text-muted-foreground hover:bg-card/60 hover:text-foreground",
													)}
													key={conn.id}
													aria-pressed={isSelected}
													onClick={() => {
														setSelectedRail(conn.id);
														setQuery("");
													}}
													type="button"
												>
													<ProviderMark label={conn.label} mark={conn.mark ?? conn.provider} size={15} />
													<span className="truncate">{conn.label}</span>
												</button>
											);
										})}
									</div>
									<div className="shrink-0 border-border max-sm:border-s max-sm:ps-1 sm:mt-1 sm:border-t sm:pt-1">
										<button
											aria-label={t("Manage providers")}
											className="flex w-full items-center gap-1.5 rounded-lg max-sm:min-h-10 px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-card hover:text-foreground transition-colors cursor-pointer"
											onClick={() => {
												setOpen(false);
												onManageProviders();
											}}
											type="button"
										>
											<HugeiconsIcon icon={Add01Icon} size={13} />
											<span className="max-sm:hidden">{t("Manage providers")}</span>
										</button>
									</div>
								</div>

								<div className="flex flex-col">
									<div className="flex items-center gap-2 border-b border-border px-3 py-2">
										<HugeiconsIcon className="text-muted-foreground" icon={Search01Icon} size={14} />
										<input
											ref={searchInput}
											className="min-h-7 min-w-0 w-full bg-transparent text-base sm:text-xs text-foreground placeholder:text-muted-foreground outline-none"
											onChange={(e) => setQuery(e.target.value)}
											aria-label={t("Search models")}
											aria-controls={listId}
											onKeyDown={navigate}
											placeholder={t("Search all models…")}
											value={query}
										/>
										<Popover.Close
											ref={close}
											aria-label={t("Close model picker")}
											className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
										>
											<HugeiconsIcon icon={Cancel01Icon} size={15} />
										</Popover.Close>
									</div>

									<div
										ref={results}
										id={listId}
										className="max-h-[min(15rem,40dvh)] overflow-y-auto p-1.5 space-y-0.5"
									>
										{filteredModels.length === 0 ? (
											<div className="px-3 py-6 text-center text-xs text-muted-foreground">
												{search
													? t('No models match "{query}"', { query })
													: (railConnection?.error ?? t("No models available"))}
											</div>
										) : (
											filteredModels.map(({ model, connection }) => {
												const isCurrent =
													model.provider === activeConnection?.id && model.id === activeModel?.id;
												return (
													<button
														className={cn(
															"flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-start transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
															isCurrent
																? "bg-accent text-foreground"
																: "hover:bg-accent/60 text-foreground",
														)}
														key={`${model.provider}:${model.id}`}
														aria-pressed={isCurrent}
														disabled={!connection.ready}
														onKeyDown={navigate}
														onClick={() => pickModel(model)}
														type="button"
													>
														<div className="min-w-0">
															<div className="truncate text-xs font-medium">{model.label}</div>
															<div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
																<span className="break-all">
																	{search && connections.length > 1 && `${connection.label} · `}
																	{model.note && model.label !== model.id
																		? `${model.id} · ${model.note}`
																		: (model.note ?? model.id)}
																</span>
																{model.reasoning && (
																	<span className="inline-flex items-center gap-0.5 text-in-progress">
																		<HugeiconsIcon icon={SparklesIcon} size={10} />
																		{t("Reasoning")}
																	</span>
																)}
																{model.vision && (
																	<span className="inline-flex items-center gap-0.5">
																		<HugeiconsIcon icon={EyeIcon} size={10} />
																		{t("Vision")}
																	</span>
																)}
															</div>
														</div>
														{isCurrent && (
															<HugeiconsIcon
																className="shrink-0 text-foreground"
																icon={Tick02Icon}
																size={14}
															/>
														)}
													</button>
												);
											})
										)}
									</div>
								</div>
							</div>
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
			{activeModel?.reasoning && activeModel.efforts.length > 0 && (
				<ThinkingLevelMenu
					level={effortFor(activeModel)}
					levels={activeModel.efforts}
					choose={(level) => pickModel(activeModel, level)}
				/>
			)}
		</>
	);
}
