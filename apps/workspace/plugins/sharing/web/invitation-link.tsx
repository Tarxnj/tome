import { useState } from "react";
import { useLabels } from "@/lib/language";

type CopyResult = "copied" | "failed";

export function useInvitationLink() {
	const [link, setLink] = useState<{ url: string; feedback?: CopyResult }>();
	const [copying, setCopying] = useState(false);
	async function copy() {
		if (!link || copying) return;
		setCopying(true);
		let feedback: CopyResult;
		try {
			await navigator.clipboard.writeText(link.url);
			feedback = "copied";
		} catch {
			feedback = "failed";
		}
		setLink((current) => (current === link ? { ...link, feedback } : current));
		setCopying(false);
	}
	return { link, setLink, copying, copy };
}

export function InvitationLink({
	label,
	invitation: { link, copying, copy },
}: {
	label: string;
	invitation: ReturnType<typeof useInvitationLink>;
}) {
	const t = useLabels();
	if (!link) return null;
	const feedback = copying ? undefined : link.feedback;
	return (
		<div className="min-w-0">
			<div className="flex items-center gap-2">
				<input
					dir="ltr"
					readOnly
					aria-label={label}
					value={link.url}
					onFocus={(event) => event.target.select()}
					className="min-h-11 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-sm text-foreground"
				/>
				<button
					type="button"
					aria-live="polite"
					className="min-h-11 shrink-0 rounded-md px-3 text-sm text-foreground hover:bg-muted disabled:opacity-60"
					disabled={copying}
					onClick={copy}
				>
					{feedback === "copied" ? t("Copied") : t("Copy link")}
				</button>
			</div>
			{feedback === "failed" && (
				<p role="alert" className="mt-2 text-destructive">
					{t("Select the link and copy it manually.")}
				</p>
			)}
		</div>
	);
}
