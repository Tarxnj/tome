import { WorkspaceChoice } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { ImageAdd01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState } from "react";
import { useTheme } from "./theme";
import { Nocturne } from "./nocturne";

const scenes = ["Plain", "Nocturne"] as const;
export function ThemePicker() {
	const t = useLabels();

	const { wallpaper, setWallpaper, setDeviceTheme, photo, savePhoto, sync } = useTheme();
	const input = useRef<HTMLInputElement>(null);
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	function choose(scene: (typeof scenes)[number]) {
		setDeviceTheme("dark");
		setWallpaper(scene);
		setError("");
	}
	async function change(file: File | null) {
		setSaving(true);
		setError("");
		try {
			await savePhoto(file);
			if (sync.enabled) return;
			if (file) setWallpaper("Photo");
			else if (wallpaper === "Photo") setWallpaper("Plain");
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Couldn’t update the wallpaper."));
		} finally {
			setSaving(false);
		}
	}
	return (
		<div className="space-y-4">
			<WorkspaceChoice
				field="wallpaper"
				label={t("Built-in themes")}
				value={wallpaper}
				choices={scenes}
				saving={saving}
				onChange={choose}
			>
				<fieldset disabled={saving}>
					<legend className="mb-2 text-sm font-semibold">{t("Built-in themes")}</legend>
					<div className="grid grid-cols-2 gap-3">
						{scenes.map((scene) => {
							const name = scene === "Plain" ? "Black" : scene;
							return (
								<button
									key={scene}
									type="button"
									className="scene-choice"
									aria-pressed={wallpaper === scene}
									onClick={() => choose(scene)}
								>
									<span className="scene-swatch" aria-hidden="true">
										{scene === "Nocturne" && <Nocturne />}
										<span />
									</span>
									<span className="flex items-center justify-between gap-2 px-3 py-2">
										{t(name)}
										{wallpaper === scene && <HugeiconsIcon icon={Tick02Icon} size={16} aria-hidden="true" />}
									</span>
								</button>
							);
						})}
					</div>
				</fieldset>
			</WorkspaceChoice>
			<fieldset disabled={saving} className="flex flex-wrap items-center gap-2 text-sm">
				<legend className="mb-2 text-sm font-semibold">{t("Custom background")}</legend>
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
					{t("Gradient")}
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
					{photo ? "Photo" : t("Upload photo")}
				</button>
			</fieldset>
			<input
				hidden
				ref={input}
				type="file"
				aria-label={t("Wallpaper file")}
				accept="image/jpeg,image/webp,image/png"
				onChange={(event) => {
					const file = event.target.files?.[0];
					if (file) void change(file);
					event.target.value = "";
				}}
			/>
			<div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
				<span>
					{sync.enabled
						? t("Photos are saved on your host and visible only to your devices.")
						: t("Photos stay on this device. Choose Still or use reduced motion to pause the animation.")}
				</span>
				{photo && (
					<>
						<button
							className="cursor-pointer font-medium text-primary hover:underline"
							type="button"
							disabled={saving}
							onClick={() => input.current?.click()}
						>
							{t("Replace photo")}
						</button>
						<button
							className="cursor-pointer font-medium text-foreground hover:underline"
							type="button"
							disabled={saving}
							onClick={() => void change(null)}
						>
							{t("Remove photo")}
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
