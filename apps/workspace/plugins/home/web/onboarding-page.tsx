import { useLabels } from "@/lib/language";
import type { ModelCatalogue, ProviderCatalogEntry } from "@tome/shared";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TomeMark } from "@/components/tome-mark";
import { Button } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { beginGuide, resumeGuide, savedGuide } from "./session-guide";
import { ProvidersView } from "../../providers/web/providers-page";

export function OnboardingPage({
	catalogue,
	providerCatalog,
	onFinish,
}: {
	catalogue: ModelCatalogue;
	providerCatalog: readonly ProviderCatalogEntry[];
	onFinish: () => void;
}) {
	const t = useLabels();

	const queryClient = useQueryClient();

	const [saving, setSaving] = useState(false);
	const { id } = useWorkspaceScope();
	const [guided, setGuided] = useState(false);
	const checkpoint = useQuery({
		queryKey: ["session-guide", id],
		queryFn: () => savedGuide(id),
		enabled: !catalogue.needsSetup,
		retry: false,
		gcTime: 0,
	});
	const [failed, setFailed] = useState(false);
	const heading = useRef<HTMLHeadingElement>(null);
	const search = useRef<HTMLInputElement>(null);
	const failure = useRef<HTMLParagraphElement>(null);
	useLayoutEffect(() => {
		const target = window.matchMedia("(pointer: fine)").matches ? search : heading;
		target.current?.focus({ preventScroll: true });
	}, []);
	useEffect(() => {
		if (!failed) return;
		const frame = requestAnimationFrame(() => failure.current?.focus());
		return () => cancelAnimationFrame(frame);
	}, [failed]);
	const complete = async (guide = false) => {
		setSaving(true);
		setFailed(false);
		try {
			await api.updateSettings({ onboardingCompleted: true });
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
			if (guide) beginGuide(id);
			onFinish();
		} catch {
			setFailed(true);
			setSaving(false);
		}
	};

	return (
		<div className="page-arrival h-full overflow-y-auto p-4 sm:p-10">
			<div className="mx-auto max-w-3xl space-y-5 sm:space-y-8">
				<div className="flex items-center gap-4">
					<div className="hidden sm:block">
						<TomeMark size={36} />
					</div>
					<div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1">
						<h1 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight sm:text-2xl">
							{t("Welcome to tome")}
						</h1>
						<p className="w-full text-sm text-muted-foreground sm:order-last">
							{catalogue.needsSetup && catalogue.connections.some((c) => c.ready && c.specialists)
								? t("Your specialist tools are connected. Choose a chat model to start.")
								: t("Choose a service or local model. You can switch anytime.")}
						</p>
						{failed && (
							<p role="alert" tabIndex={-1} ref={failure} className="text-sm text-destructive">
								{t("Could not save setup. Check your connection and try again.")}
							</p>
						)}
						{!catalogue.needsSetup ? (
							<div className="flex flex-wrap gap-2 max-sm:mt-2">
								<Button className="max-sm:h-11" disabled={saving} onClick={() => void complete()}>
									<span>{t("Start chatting")}</span>
									<HugeiconsIcon icon={ArrowRight01Icon} className="rtl:-scale-x-100" size={15} />
								</Button>
								<Button
									className="max-sm:h-11"
									variant="outline"
									disabled={saving || checkpoint.isLoading}
									onClick={() => {
										if (!checkpoint.data) return void complete(true);
										resumeGuide(id, checkpoint.data);
										onFinish();
									}}
								>
									{checkpoint.data ? t("Resume guide") : t("Start guided session")}
								</Button>
							</div>
						) : (
							<Button
								className="max-sm:h-11"
								disabled={saving}
								onClick={() => void complete()}
								size="sm"
								variant="ghost"
							>
								{t("Skip for now")}
							</Button>
						)}
					</div>
				</div>

				{catalogue.needsSetup && (
					<label className="flex cursor-pointer items-center gap-3 text-sm">
						<input
							type="checkbox"
							checked={guided}
							onChange={(e) => setGuided(e.target.checked)}
							className="size-4 accent-foreground"
						/>
						{t("Guide me through a chat and file edit after connecting")}
					</label>
				)}
				<ProvidersView
					catalogue={catalogue}
					searchRef={search}
					onConnected={() => void complete(guided)}
					providerCatalog={providerCatalog}
				/>
			</div>
		</div>
	);
}
