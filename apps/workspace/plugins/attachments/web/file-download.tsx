import { useLabels } from "@/lib/language";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/primitives";
import { downloadAuthenticatedFile } from "@/lib/downloads";

export function FileDownload({ url, filename, inList = false }: { url: string; filename: string; inList?: boolean }) {
	const t = useLabels();

	const download = useMutation({ mutationFn: () => downloadAuthenticatedFile(url, filename) });
	return (
		<>
			<Button
				size={inList ? "sm" : "icon"}
				variant={inList ? "outline" : "ghost"}
				aria-label={inList ? t("Download {file}", { file: filename }) : t("Download")}
				title={t("Download {file}", { file: filename })}
				disabled={download.isPending}
				onClick={() => download.mutate()}
			>
				{inList ? t("Download") : <HugeiconsIcon icon={Download01Icon} size={16} />}
			</Button>
			{download.isError && (
				<p role="alert" className="w-full text-xs text-destructive">
					{t("Download failed. Check your connection or try the latest version.")}
				</p>
			)}
		</>
	);
}
