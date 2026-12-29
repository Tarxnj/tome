import { useLabels } from "@/lib/language";
import type { AppFrame, PreviewInput, ResourceAccess } from "@tome/shared";
import { useState } from "react";
import { PreviewScreen, usePreviewFrame } from "../../preview/web/preview-screen";

const unavailable = "Preview unavailable. Check with the host.";

async function readFrame(url: string, signal: AbortSignal): Promise<AppFrame> {
	const response = await fetch(url, { signal });
	if (!response.ok) throw new Error(unavailable);
	return response.json();
}
export default function GuestPreview({ path, access }: { path: string; access: ResourceAccess }) {
	const t = useLabels();

	const [attempt, retry] = useState(0);
	const { frame, failure, interacting } = usePreviewFrame(path, readFrame, attempt);
	const [error, setError] = useState("");
	const [text, setText] = useState("");
	async function send(input: PreviewInput) {
		interacting();
		try {
			const response = await fetch(path, { method: "POST", body: JSON.stringify(input) });
			if (!response.ok) throw new Error();
			setError("");
			if (input.action === "text") setText((value) => (value === input.text ? "" : value));
		} catch {
			setError(t("Could not send input. Check your connection and permission."));
		}
	}
	return (
		<section className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4" aria-label={t("Shared preview")}>
			<p className="text-sm font-medium truncate">{frame?.title || t("Live preview")}</p>
			<p className="text-xs text-muted-foreground">
				{access === "read"
					? t("Watching the host’s preview.")
					: t("You share this screen with everyone here. Avoid entering private information.")}
			</p>
			{failure || error ? (
				<p role="alert" className="text-sm">
					{failure === unavailable ? t(unavailable) : failure || error}
					{failure && (
						<button
							type="button"
							className="ms-2 underline"
							onClick={() => {
								setError("");
								retry((n) => n + 1);
							}}
						>
							{t("Reconnect preview")}
						</button>
					)}
				</p>
			) : null}
			{frame ? (
				<div className="flex flex-1 min-h-32 items-start justify-center [container-type:size]">
					<PreviewScreen key={frame.viewportId} frame={frame} {...(access === "edit" && { send })} />
				</div>
			) : (
				!failure && <p role="status">{t("Loading preview…")}</p>
			)}
			{frame && access === "edit" && (
				<form
					className="flex gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (text && frame.image) {
							void send({ action: "text", text, viewportId: frame.viewportId });
						}
					}}
				>
					<input
						aria-label={t("Text for preview")}
						maxLength={4096}
						value={text}
						onChange={(event) => setText(event.target.value)}
						className="flex-1 min-w-0 border rounded-lg p-2"
						placeholder={t("Tap a field, then type here")}
					/>
					<button
						type="submit"
						disabled={!text || !frame.image}
						className="px-3 text-sm rounded-lg bg-primary text-primary-foreground disabled:opacity-50"
					>
						{t("Insert")}
					</button>
				</form>
			)}
		</section>
	);
}
