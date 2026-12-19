import { ImageAdd01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState } from "react";
import { useTheme } from "./theme";
import { Nocturne } from "./nocturne";

export function ThemePicker() {
	const { wallpaper, setWallpaper, setDeviceTheme, photo, savePhoto } = useTheme();
	const input = useRef<HTMLInputElement>(null);
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	async function change(file: File | null) {
		setSaving(true);
		setError("");
		try {
			await savePhoto(file);
			if (file) setWallpaper("Photo");
			else if (wallpaper === "Photo") setWallpaper("Plain");
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "Couldn’t update the wallpaper.");
		} finally {
			setSaving(false);
		}
	}
	return (
		<div className="space-y-4">
			<fieldset disabled={saving}>
				<legend className="mb-2 text-sm font-semibold">Built-in themes</legend>
				<div className="grid grid-cols-2 gap-3">
					{(["Plain", "Nocturne"] as const).map((scene) => {
						const name = scene === "Plain" ? "Black" : scene;
						return (
							<button
								key={scene}
								type="button"
								className="scene-choice"
								aria-pressed={wallpaper === scene}
								onClick={() => {
									setDeviceTheme("dark");
									setWallpaper(scene);
									setError("");
								}}
							>
								<span className="scene-swatch" aria-hidden="true">
									{scene === "Nocturne" && <Nocturne />}
									<span />
								</span>
								<span className="flex items-center justify-between gap-2 px-3 py-2">
									{name}
									{wallpaper === scene && <HugeiconsIcon icon={Tick02Icon} size={16} aria-hidden="true" />}
								</span>
							</button>
						);
					})}
				</div>
			</fieldset>
			<fieldset disabled={saving} className="flex flex-wrap items-center gap-2 text-sm">
				<legend className="sr-only">Custom background</legend>
				<span className="mr-1 text-muted-foreground">Custom background</span>
				<button
					type="button"
					className="background-option"
					aria-pressed={wallpaper === "Gradient"}
					onClick={() => {
						setError("");
						setWallpaper("Gradient");
					}}
				>
					<span data-wallpaper="Gradient" />
					Gradient
				</button>
				<button
					type="button"
					className="background-option"
					aria-pressed={wallpaper === "Photo"}
					disabled={photo === undefined}
					onClick={() => {
						setError("");
						if (photo) setWallpaper("Photo");
						else input.current?.click();
					}}
				>
					{photo ? <span data-wallpaper="Photo" /> : <HugeiconsIcon icon={ImageAdd01Icon} size={16} />}
					{photo ? "Photo" : "Upload photo"}
				</button>
			</fieldset>
			<input
				hidden
				ref={input}
				type="file"
				aria-label="Wallpaper file"
				accept="image/jpeg,image/webp,image/png"
				onChange={(event) => {
					const file = event.target.files?.[0];
					if (file) void change(file);
					event.target.value = "";
				}}
			/>
			<div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
				<span>Photos stay on this device. Choose Still or use reduced motion to pause the animation.</span>
				{photo && (
					<>
						<button
							className="cursor-pointer font-medium text-primary hover:underline"
							type="button"
							onClick={() => input.current?.click()}
						>
							Replace photo
						</button>
						<button
							className="cursor-pointer font-medium text-foreground hover:underline"
							type="button"
							onClick={() => void change(null)}
						>
							Remove photo
						</button>
					</>
				)}
			</div>
			{error && (
				<p className="mt-2 text-sm text-destructive" role="alert">
					{error}
				</p>
			)}
		</div>
	);
}
