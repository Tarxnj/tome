import {
	motions,
	chatFonts,
	bubbleStyles,
	replySounds,
	type ThemeFile,
	type ThemePalette,
	readingWidths,
	textSizes,
	readSchema,
	ThemeFileSchema,
} from "@tome/shared";
import { useState, useRef } from "react";
import { ComputerIcon, Moon02Icon, Sun03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { defaultPalette, gradientColors, themeChanges } from "./theme-colors";
import { playChime } from "./reply-effect";
import { WorkspaceBackdrop } from "./workspace-backdrop";
import { defaultChatScene, useTheme } from "./theme";
import { Button } from "@/components/ui/primitives";
import { TomeMark } from "@/components/tome-mark";
import { ThemePicker } from "./theme-picker";

const modes = [
	{ id: "system", label: "System", icon: ComputerIcon },
	{ id: "light", label: "Light", icon: Sun03Icon },
	{ id: "dark", label: "Dark", icon: Moon02Icon },
] as const;

function Choice<T extends string>({
	title,
	choices,
	value,
	select,
}: {
	title: string;
	choices: readonly T[];
	value: T;
	select: (value: T) => void;
}) {
	return (
		<fieldset className="min-w-0">
			<legend className="mb-2 text-sm font-semibold">{title}</legend>
			<div className="appearance-options">
				{choices.map((choice) => (
					<button key={choice} type="button" aria-pressed={value === choice} onClick={() => select(choice)}>
						{choice}
					</button>
				))}
			</div>
		</fieldset>
	);
}

export function AppearanceSettings() {
	const picker = useRef<HTMLInputElement>(null);
	const [error, setError] = useState("");
	const {
		palette,
		applyAppearance,
		wallpaper,
		chatVisibility,
		setChatVisibility,
		chatBlur,
		setChatBlur,
		motion,
		setMotion,
		font,
		setFont,
		bubbles,
		setBubbles,
		sound,
		setSound,
		installPalette,
		theme,
		setTheme,
		setWallpaper,
		textSize,
		setTextSize,
		readingWidth,
		setReadingWidth,
	} = useTheme();
	const colors: ThemePalette = palette ?? defaultPalette;
	function colorInput(key: "light" | "dark" | "sky" | "horizon", title: string) {
		const value = { ...gradientColors, ...colors }[key];
		return (
			<label className="flex min-w-0 items-center gap-2 rounded-xl border border-border p-2 text-sm">
				<input
					type="color"
					aria-label={title}
					value={value}
					className="size-8 shrink-0 cursor-pointer rounded-md bg-transparent"
					onChange={(event) =>
						installPalette({ ...colors, name: palette?.name ?? "My theme", [key]: event.target.value })
					}
				/>
				<span className="min-w-0">
					{title}
					<span className="block font-mono text-xs text-muted-foreground">{value}</span>
				</span>
			</label>
		);
	}
	function exportTheme() {
		const file: ThemeFile = {
			...colors,
			name: palette?.name ?? (wallpaper === "Nocturne" ? "Nocturne" : "tome"),
			theme,
			font,
			bubbles,
			motion,
			sound,
			readingWidth,
			textSize,
			chatVisibility,
			chatBlur,
			wallpaper: wallpaper === "Photo" ? "Plain" : wallpaper,
		};
		const link = document.createElement("a");
		link.href = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(file, null, 2))}`;
		link.download = "tome-theme.json";
		link.click();
	}

	return (
		<div className="max-w-2xl space-y-6">
			<div>
				<h1 className="text-2xl font-semibold tracking-tight">Appearance</h1>
				<p className="mt-1 text-sm text-muted-foreground">
					Choose a theme for this device. The same theme appears in chats, panels and settings.
				</p>
			</div>
			<ThemePicker />
			<section aria-label="Chat preview" className="chat-preview rounded-2xl border border-border bg-card p-5">
				<WorkspaceBackdrop sample surface="chat" />
				<div className="flex items-center gap-2 text-sm font-semibold">
					<TomeMark size={24} />
					tome
				</div>
				<p data-chat-message="assistant" className="mt-3 text-conversation">
					Your report is ready for review.
				</p>
				<div
					data-chat-message="user"
					className="mt-3 ml-auto w-fit rounded-2xl bg-accent px-4 py-2 text-conversation text-foreground"
				>
					Show me the highlights.
				</div>
			</section>
			<div className="grid grid-cols-2 gap-5">
				<label className="text-sm font-medium">
					Workspace visibility{" "}
					<span className="float-right text-muted-foreground tabular-nums">{chatVisibility}%</span>
					<input
						type="range"
						aria-label="Workspace visibility"
						className="mt-2 block w-full accent-primary"
						min={0}
						max={100}
						value={chatVisibility}
						onChange={(event) => setChatVisibility(event.target.valueAsNumber)}
					/>
				</label>
				<label className="text-sm font-medium">
					Workspace blur <span className="float-right text-muted-foreground tabular-nums">{chatBlur}px</span>
					<input
						type="range"
						aria-label="Workspace blur"
						className="mt-2 block w-full accent-primary"
						disabled={!chatVisibility}
						min={0}
						max={16}
						value={chatBlur}
						onChange={(event) => setChatBlur(event.target.valueAsNumber)}
					/>
				</label>
			</div>
			<div className="grid gap-5 @xl:grid-cols-2">
				<Choice title="Background motion" choices={motions} value={motion} select={setMotion} />

				<fieldset>
					<legend className="mb-2 text-sm font-semibold">Mode</legend>
					<div className="appearance-options">
						{modes.map(({ id, label, icon }) => (
							<button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)}>
								<HugeiconsIcon icon={icon} size={16} />
								{label}
							</button>
						))}
					</div>
				</fieldset>
			</div>
			<fieldset>
				<legend className="mb-2 text-sm font-semibold">Theme colors</legend>
				<input
					aria-label="Theme name"
					placeholder={wallpaper === "Nocturne" ? "Nocturne" : "tome"}
					maxLength={36}
					key={colors.name}
					defaultValue={palette?.name ?? ""}
					className="mb-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
					onBlur={(event) => {
						const name = event.currentTarget.value.trim();
						if (name && name !== colors.name) installPalette({ ...colors, name });
						else event.currentTarget.value = palette?.name ?? "";
					}}
					onKeyDown={(event) => {
						if (event.key === "Enter") event.currentTarget.blur();
					}}
				/>
				<div className="grid grid-cols-2 gap-2">
					{colorInput("light", "Light accent")}
					{colorInput("dark", "Dark accent")}
					{wallpaper === "Gradient" && (
						<>
							{colorInput("sky", "Sky color")}
							{colorInput("horizon", "Horizon color")}
						</>
					)}
				</div>
				<div className="mt-3 flex flex-wrap items-center gap-2">
					<input
						ref={picker}
						type="file"
						hidden
						accept=".json,application/json"
						aria-label="Theme file"
						onChange={async (event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (!file) return;
							try {
								if (file.size > 4096) throw new Error();
								const colors = readSchema(ThemeFileSchema, JSON.parse(await file.text()));
								applyAppearance(themeChanges(colors));
								setError("");
							} catch {
								setError("Choose a small JSON theme with a name, hex colors and supported display settings.");
							}
						}}
					/>
					{palette && (
						<button
							type="button"
							className="flex items-center gap-2 text-sm font-medium"
							onClick={() => installPalette(null)}
						>
							<span className="size-5 rounded-full bg-primary" />
							Remove {palette.name}
						</button>
					)}
					<Button size="sm" variant="outline" onClick={() => picker.current?.click()}>
						Import theme
					</Button>
					<Button size="sm" variant="outline" onClick={exportTheme}>
						Export theme
					</Button>
					{error && (
						<p role="alert" className="text-sm text-destructive">
							{error}
						</p>
					)}
				</div>
			</fieldset>
			<div className="grid gap-5 @xl:grid-cols-2">
				<Choice title="Chat font" choices={chatFonts} value={font} select={setFont} />
				<Choice title="Message bubbles" choices={bubbleStyles} value={bubbles} select={setBubbles} />
				<Choice title="Chat text size" choices={textSizes} value={textSize} select={setTextSize} />
				<Choice title="Reading width" choices={readingWidths} value={readingWidth} select={setReadingWidth} />
				<Choice
					title="Reply sound"
					choices={replySounds}
					value={sound}
					select={(next) => {
						setSound(next);
						if (next === "Chime") playChime();
					}}
				/>
			</div>
			<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
				<details className="max-w-sm text-sm">
					<summary className="cursor-pointer font-medium">Custom stylesheet</summary>
					<p className="mt-2 text-muted-foreground">
						Save <code>appearance.css</code> in the host data folder and reload. Remove the file to restore the
						built-in styles.
					</p>
				</details>
				<Button
					variant="outline"
					size="sm"
					onClick={() => {
						if (palette) installPalette(null);
						setError("");
						setTheme("dark");
						setWallpaper("Plain");
						setChatVisibility(defaultChatScene.chatVisibility);
						setChatBlur(defaultChatScene.chatBlur);
						setTextSize(textSizes[0]);
						setReadingWidth(readingWidths[0]);
						setFont(chatFonts[0]);
						setBubbles(bubbleStyles[0]);
						setMotion(motions[0]);
						setSound(replySounds[0]);
					}}
				>
					Reset appearance
				</Button>
			</div>
		</div>
	);
}
