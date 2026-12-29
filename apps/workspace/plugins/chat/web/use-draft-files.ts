import { useLayoutEffect, useRef } from "react";
import { prepareFile, type InputHandler } from "@/extensions/workspace-input";
import { maxAttachmentBytes } from "@tome/shared";
import { useLabels } from "@/lib/language";
import { api } from "@/lib/workspace-api";
import { fileToBase64 } from "../../attachments/web/file-base64";
import type { useMessageFields } from "./opening-input";

type Uploads = Pick<
	ReturnType<typeof useMessageFields>,
	"uploading" | "setUploading" | "setAttachments" | "setUploadError"
> & {
	agentId: string;
	profileId: string;
	channelId: string | null;
	handlers: readonly InputHandler[] | undefined;
	disabled: boolean;
};

export function useDraftFiles({
	agentId,
	profileId,
	channelId,
	handlers,
	disabled,
	uploading,
	setUploading,
	setAttachments,
	setUploadError,
}: Uploads) {
	const t = useLabels();
	const fileInputRef = useRef<HTMLInputElement>(null);
	const busy = useRef(false);
	const active = useRef<{ signal: AbortSignal; prepare(file: File): Promise<File | null> } | null>(null);
	// Cancel workspace conversions on switch. Ordinary uploads still belong to their original draft.
	useLayoutEffect(() => {
		if (disabled) return;
		const session = new AbortController();
		const { signal } = session;
		active.current = {
			signal,
			prepare: (file) => prepareFile(handlers, file, { agentId, profileId, channelId, signal }),
		};
		return () => {
			active.current = null;
			session.abort();
		};
	}, [agentId, profileId, channelId, handlers, disabled]);

	const handleUploadFiles = async (files: FileList | readonly File[]) => {
		const upload = active.current;
		if (!upload || disabled || !fileInputRef.current || fileInputRef.current.matches(":disabled")) return;
		const { signal, prepare } = upload;
		const list = Array.from(files);
		if (!list.length || list.some((file) => !(file instanceof File))) return;
		const pending = busy.current || uploading;
		if (list.length > 6 || pending) {
			setUploadError(pending ? t("Wait for the current upload to finish.") : t("Choose up to six files at a time."));
			return;
		}
		busy.current = true;
		setUploading(true);
		setUploadError(null);
		try {
			const failures: string[] = [];
			for (const original of list) {
				try {
					const file = await prepare(original);
					if (!file) throw new Error(t("Upload failed"));
					if (!file.size || file.size > maxAttachmentBytes)
						throw new Error(
							t("Choose a nonempty file up to {size} MiB.", { size: maxAttachmentBytes / (1024 * 1024) }),
						);
					const dataBase64 = await fileToBase64(file);
					const att = await api.uploadAttachment({
						filename: file.name,
						mimeType: file.type || "application/octet-stream",
						dataBase64,
					});
					setAttachments((prev) => [...prev, att]);
				} catch (error) {
					if (signal.aborted && error === signal.reason) continue;
					const reason = error instanceof Error ? error.message : t("Upload failed");
					failures.push(list.length === 1 ? reason : `${original.name}: ${reason}`);
				}
			}
			if (failures.length) setUploadError(failures.join("\n"));
		} finally {
			busy.current = false;
			setUploading(false);
		}
	};
	return { handleUploadFiles, fileInputRef };
}
