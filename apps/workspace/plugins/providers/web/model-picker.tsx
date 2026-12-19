import { Popover } from "@base-ui/react/popover";
import type { ModelCatalogue, ModelOption, ThinkingLevel } from "@tome/shared";
import {
	Add01Icon,
	ArrowDown01Icon,
	EyeIcon,
	Search01Icon,
	SparklesIcon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/class-names";
import { ProviderMark } from "./brand-marks";
import { ThinkingLevelMenu } from "./thinking-level";

export function ModelPicker({
	triggerRef,
	catalogue,
	providerId,
	modelId,
	thinkingLevel,
	onChange,
	onManageProviders,
}: {
	triggerRef?: React.Ref<HTMLButtonElement>;
	catalogue: ModelCatalogue;
	providerId: string | null;
	modelId: string | null;
	thinkingLevel: ThinkingLevel | null;
	onChange: (next: { provider: string; modelId: string; thinkingLevel: ThinkingLevel }) => void;
	onManageProviders: () => void;
}) {
	const searchInput = useRef<HTMLInputElement>(null);
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const activeProviderId = providerId || catalogue.defaultProvider || catalogue.connections[0]?.id || null;
	const [selectedRail, setSelectedRail] = useState<string | null>(activeProviderId);

	useEffect(() => {
		if (open) {
			setSelectedRail(activeProviderId);
			setQuery("");
		}
	}, [open, activeProviderId]);

	const activeConnection = useMemo(
		() => catalogue.connections.find((c) => c.id === activeProviderId) ?? catalogue.connections[0],
		[catalogue.connections, activeProviderId],
	);
	const activeModel = useMemo(
		() =>
			activeConnection?.models.find((m) => m.id === (modelId || catalogue.defaultModel)) ??
			activeConnection?.models[0],
		[activeConnection, modelId, catalogue.defaultModel],
	);

	const railConnection = useMemo(
		() => catalogue.connections.find((c) => c.id === selectedRail) ?? catalogue.connections[0],
		[catalogue.connections, selectedRail],
	);

	const filteredModels = useMemo(() => {
		const q = query.trim().toLowerCase();
		const list = railConnection?.models ?? [];
		if (!q) return list;
		return list.filter(
			(m) =>
				m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.note?.toLowerCase().includes(q),
		);
	}, [railConnection, query]);

	if (catalogue.connections.length === 0) {
		return (
			<button
				className="inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-border px-3 text-xs font-medium text-muted-foreground hover:border-foreground/30 hover:text-foreground transition-colors cursor-pointer"
				onClick={onManageProviders}
				type="button"
			>
				<HugeiconsIcon icon={Add01Icon} size={13} />
				<span>Connect AI provider</span>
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
			<Popover.Root onOpenChange={setOpen} open={open}>
				<Popover.Trigger
					ref={triggerRef}
					aria-label={`Choose model, currently ${activeModel?.label ?? "unselected"}`}
					className="inline-flex h-9 max-w-[9rem] min-w-0 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[28rem]:max-w-[220px]"
					type="button"
				>
					<span className="hidden @min-[23rem]:inline-flex">
						<ProviderMark
							label={activeConnection?.label ?? null}
							mark={activeConnection?.mark ?? activeConnection?.provider}
							size={15}
						/>
					</span>
					<span className="truncate text-foreground">{activeModel?.label ?? "Select model"}</span>
					<HugeiconsIcon className="shrink-0 opacity-60" icon={ArrowDown01Icon} size={13} />
				</Popover.Trigger>

				<Popover.Portal>
					<Popover.Positioner align="start" className="z-50" side="top" sideOffset={8}>
						<Popover.Popup
							initialFocus={searchInput}
							className="w-[460px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl outline-none"
						>
							<div className="grid grid-cols-[minmax(98px,32%)_minmax(0,1fr)]">
								<div className="flex flex-col border-r border-border bg-secondary/40 p-1.5">
									<div className="flex-1 space-y-0.5 overflow-y-auto max-h-[280px]">
										{catalogue.connections.map((conn) => {
											const isSelected = conn.id === railConnection?.id;
											return (
												<button
													className={cn(
														"flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer",
														isSelected
															? "bg-card text-foreground shadow-2xs"
															: "text-muted-foreground hover:bg-card/60 hover:text-foreground",
													)}
													key={conn.id}
													onClick={() => setSelectedRail(conn.id)}
													type="button"
												>
													<ProviderMark label={conn.label} mark={conn.mark ?? conn.provider} size={15} />
													<span className="truncate">{conn.label}</span>
												</button>
											);
										})}
									</div>
									<div className="mt-1 border-t border-border pt-1">
										<button
											className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-card hover:text-foreground transition-colors cursor-pointer"
											onClick={() => {
												setOpen(false);
												onManageProviders();
											}}
											type="button"
										>
											<HugeiconsIcon icon={Add01Icon} size={13} />
											<span>Manage providers</span>
										</button>
									</div>
								</div>

								<div className="flex flex-col">
									<div className="flex items-center gap-2 border-b border-border px-3 py-2">
										<HugeiconsIcon className="text-muted-foreground" icon={Search01Icon} size={14} />
										<input
											ref={searchInput}
											className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
											onChange={(e) => setQuery(e.target.value)}
											aria-label="Search models"
											placeholder="Search models…"
											value={query}
										/>
									</div>

									<div className="max-h-[228px] overflow-y-auto p-1.5 space-y-0.5">
										{filteredModels.length === 0 ? (
											<div className="px-3 py-6 text-center text-xs text-muted-foreground">
												No models match "{query}"
											</div>
										) : (
											filteredModels.map((model) => {
												const isCurrent =
													model.provider === activeConnection?.id && model.id === activeModel?.id;
												return (
													<button
														className={cn(
															"flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer",
															isCurrent
																? "bg-accent text-foreground"
																: "hover:bg-accent/60 text-foreground",
														)}
														key={`${model.provider}:${model.id}`}
														disabled={!railConnection?.ready}
														onClick={() => pickModel(model)}
														type="button"
													>
														<div className="min-w-0">
															<div className="truncate text-xs font-medium">{model.label}</div>
															<div className="flex items-center gap-2 text-[11px] text-muted-foreground">
																<span className="truncate">
																	{model.note ? `${model.id} · ${model.note}` : model.id}
																</span>
																{model.reasoning && (
																	<span className="inline-flex items-center gap-0.5 text-in-progress">
																		<HugeiconsIcon icon={SparklesIcon} size={10} />
																		Reasoning
																	</span>
																)}
																{model.vision && (
																	<span className="inline-flex items-center gap-0.5">
																		<HugeiconsIcon icon={EyeIcon} size={10} />
																		Vision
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
