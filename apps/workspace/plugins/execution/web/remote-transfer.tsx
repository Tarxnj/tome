import { useLabels } from "@/lib/language";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { api } from "@/lib/workspace-api";
import { Button } from "@/components/ui/primitives";
import { fileToBase64 } from "../../attachments/web/file-base64";
import { remoteTransferLimit } from "../contract";

export function RemoteTransfer({
	agentId,
	channelId,
	machine,
	folder,
	selectedFile,
}: {
	agentId: string;
	channelId: string;
	machine: string;
	folder: string;
	selectedFile: string | null;
}) {
	const t = useLabels();

	const picker = useRef<HTMLInputElement>(null);
	const cache = useQueryClient();
	const transfer = useMutation({
		mutationFn: async (target: File | string) => {
			if (typeof target === "string") {
				await api.transferWorkspaceFile(agentId, channelId, machine, target);
				return;
			}
			if (target.size > remoteTransferLimit) throw new Error(t("Choose a file up to 8 MiB."));
			const path = folder ? `${folder}/${target.name}` : target.name;
			await api.transferWorkspaceFile(agentId, channelId, machine, path, await fileToBase64(target));
			await cache.invalidateQueries({ queryKey: ["workspace-files", agentId, channelId] });
			return t("Uploaded {file} to {machine}", { file: target.name, machine: machine.replace(/^ssh:/, "") });
		},
	});
	return (
		<>
			<input
				type="file"
				ref={picker}
				hidden
				onChange={(event) => {
					const file = event.currentTarget.files?.[0];
					if (file) transfer.mutate(file);
					event.currentTarget.value = "";
				}}
			/>
			<Button
				className="max-md:min-h-11 max-md:text-sm"
				size="sm"
				variant="ghost"
				disabled={transfer.isPending}
				title={`${machine} · Up to 8 MiB`}
				onClick={() => (selectedFile ? transfer.mutate(selectedFile) : picker.current?.click())}
			>
				{transfer.isPending ? t("Transferring…") : selectedFile ? t("Download") : t("Upload")}
			</Button>
			{transfer.data && (
				<p role="status" className="order-last col-span-full pb-1 text-muted-foreground wrap-anywhere">
					{transfer.data}
				</p>
			)}
			{transfer.error && (
				<div className="order-last col-span-full flex items-center justify-between gap-2 text-destructive">
					<span role="alert" className="wrap-anywhere">
						{transfer.error.message}
					</span>
					<Button
						size="sm"
						variant="ghost"
						className="max-md:min-h-11 max-md:text-sm"
						aria-label={t("Dismiss transfer error")}
						onClick={() => transfer.reset()}
					>
						{t("Dismiss")}
					</Button>
				</div>
			)}
		</>
	);
}
