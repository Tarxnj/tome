import { useLabels } from "@/lib/language";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/primitives";
import { useState } from "react";
import { playbackType } from "@tome/shared";
import { downloadBlob, fetchFile } from "@/lib/downloads";

export function FileDownload({
	url,
	filename,
	inList = false,
	loaded,
}: {
	url: string;
	filename: string;
	inList?: boolean;
	loaded?: Blob;
}) {
	const t = useLabels();
	const [ready, setReady] = useState<File>();
	const share = typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches;
	const download = useMutation({
		mutationFn: async () => {
			const file = ready ?? (loaded ? { filename, blob: loaded } : await fetchFile(url, filename));
			const local =
				file instanceof File
					? file
					: new File([file.blob], file.filename, {
							type: playbackType(file.filename) ?? file.blob.type,
						});
			const data = { files: [local] };
			if (share && navigator.canShare?.(data)) {
				try {
					await navigator.share(data);
					setReady(undefined);
				} catch (error) {
					if (error instanceof DOMException && error.name === "AbortError") return;
					if (!ready && error instanceof DOMException && error.name === "NotAllowedError") {
						setReady(local);
						return;
					}
					throw error;
				}
			} else downloadBlob(local, local.name);
		},
	});
	return (
		<>
			<Button
				size={inList || ready ? "sm" : "icon"}
				variant={inList ? "outline" : "ghost"}
				aria-label={ready ? t("Save file") : inList ? t("Download {file}", { file: filename }) : t("Download")}
				title={t("Download {file}", { file: filename })}
				disabled={download.isPending}
				onClick={() => download.mutate()}
			>
				{ready ? t("Save file") : inList ? t("Download") : <HugeiconsIcon icon={Download01Icon} size={16} />}
			</Button>
			{download.isError && (
				<p role="alert" className="w-full text-xs text-destructive">
					{t("Download failed. Check your connection or try the latest version.")}
				</p>
			)}
		</>
	);
}
