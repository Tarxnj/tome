import type { ModelCatalogue, ProviderCatalogEntry } from "@tome/shared";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TomeMark } from "@/components/tome-mark";
import { Button } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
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
	const queryClient = useQueryClient();

	const [saving, setSaving] = useState(false);
	const [failed, setFailed] = useState(false);
	const complete = async () => {
		setSaving(true);
		setFailed(false);
		try {
			await api.updateSettings({ onboardingCompleted: true });
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
			onFinish();
		} catch {
			setFailed(true);
			setSaving(false);
		}
	};

	return (
		<div className="page-arrival h-full overflow-y-auto px-5 py-6 sm:px-10 sm:py-10">
			<div className="mx-auto max-w-3xl space-y-8">
				<div className="flex flex-wrap items-center justify-between gap-4">
					<div className="flex items-center gap-4">
						<TomeMark size={36} />
						<div className="min-w-0 space-y-1">
							<h1 className="text-2xl font-semibold tracking-tight text-foreground">Welcome to tome</h1>
							<p className="max-w-lg text-sm text-muted-foreground">
								Choose a service or local model. You can switch anytime.
							</p>
						</div>
					</div>
					{failed && (
						<p role="alert" className="text-sm text-destructive">
							Could not save setup. Check your connection and try again.
						</p>
					)}
					<div className="flex items-center gap-2 pt-1">
						{!catalogue.needsSetup ? (
							<Button disabled={saving} onClick={() => void complete()}>
								<span>Start chatting</span>
								<HugeiconsIcon icon={ArrowRight01Icon} size={15} />
							</Button>
						) : (
							<Button disabled={saving} onClick={() => void complete()} size="sm" variant="ghost">
								Skip for now
							</Button>
						)}
					</div>
				</div>

				<ProvidersView
					catalogue={catalogue}
					onConnected={() => void complete()}
					providerCatalog={providerCatalog}
				/>
			</div>
		</div>
	);
}
