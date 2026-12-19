import type { AppFrame, PreviewInput, ResourceAccess } from "@tome/shared";
import { useState } from "react";
import { PreviewScreen, usePreviewFrame } from "../../preview/web/preview-screen";

async function readFrame(url: string, signal: AbortSignal): Promise<AppFrame> {
	const response = await fetch(url, { signal });
	if (!response.ok) throw new Error("Preview unavailable. Check with the host.");
	return response.json();
}
export default function GuestPreview({ path, access }: { path: string; access: ResourceAccess }) {
	const [attempt, retry] = useState(0);
	const { frame, failure } = usePreviewFrame(path, readFrame, attempt);
	const [error, setError] = useState("");
	const [text, setText] = useState("");
	async function send(input: PreviewInput) {
		try {
			const response = await fetch(path, { method: "POST", body: JSON.stringify(input) });
			if (!response.ok) throw new Error();
			setError("");
			if (input.action === "text") setText((value) => (value === input.text ? "" : value));
		} catch {
			setError("Could not send input. Check your connection and permission.");
		}
	}
	return (
		<section className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4" aria-label="Shared preview">
			<p className="text-sm font-medium truncate">{frame?.title || "Live preview"}</p>
			<p className="text-xs text-muted-foreground">
				{access === "read"
					? "Watching the host’s preview."
					: "You share this screen with everyone here. Avoid entering private information."}
			</p>
			{failure || error ? (
				<p role="alert" className="text-sm">
					{failure || error}
					{failure && (
						<button
							type="button"
							className="ml-2 underline"
							onClick={() => {
								setError("");
								retry((n) => n + 1);
							}}
						>
							Reconnect preview
						</button>
					)}
				</p>
			) : null}
			{frame?.image ? (
				<div className="flex justify-center">
					<PreviewScreen frame={frame} {...(access === "edit" && { send })} />
				</div>
			) : (
				!failure && <p role="status">Loading preview…</p>
			)}
			{frame && access === "edit" && (
				<form
					className="flex gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (text) {
							void send({ action: "text", text });
						}
					}}
				>
					<input
						aria-label="Text for preview"
						maxLength={4096}
						value={text}
						onChange={(event) => setText(event.target.value)}
						className="flex-1 min-w-0 border rounded-lg p-2"
						placeholder="Tap a field, then type here"
					/>
					<button
						type="submit"
						disabled={!text}
						className="px-3 text-sm rounded-lg bg-primary text-primary-foreground disabled:opacity-50"
					>
						Insert
					</button>
				</form>
			)}
		</section>
	);
}
