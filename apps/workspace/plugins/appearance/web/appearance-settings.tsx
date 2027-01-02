import { ManagedSetting } from "../../workspace/web/managed-settings";
import { WorkspaceSetting, WorkspaceChoice } from "@/extensions/workspace-context";
import { useLanguage, useLabels } from "@/lib/language";
import { downloadBlob } from "@/lib/downloads";
import { languagePacks, interfaceLanguages } from "@/languages/catalogs";
import type { Label } from "@/languages/labels";
import {
	isCompositionKey,
	activityLevels,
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
import { useMutation } from "@tanstack/react-query";
import { useState, useRef } from "react";
import { ComputerIcon, Moon02Icon, Sun03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { defaultPalette, gradientColors, themeChanges } from "./theme-colors";
import { playChime } from "./reply-effect";
import { WorkspaceBackdrop } from "./workspace-backdrop";
import { defaultChatScene, useTheme } from "./theme";
import { Button, Switch } from "@/components/ui/primitives";
import { TomeMark } from "@/components/tome-mark";
import { ThemePicker } from "./theme-picker";

const modes = [
	{ id: "system", label: "System", icon: ComputerIcon },
	{ id: "light", label: "Light", icon: Sun03Icon },
	{ id: "dark", label: "Dark", icon: Moon02Icon },
] as const;

function Choice<T extends Label>({
	field,
	title,
	choices,
	value,
	select,
}: {
	field: "font" | "bubbles" | "textSize" | "readingWidth" | "chatActivity" | "motion" | "sound";
	title: string;
	choices: readonly T[];
	value: T;
	select: (value: T) => void;
}) {
	const t: (key: Label) => string = useLabels();
	return (
		<WorkspaceChoice field={field} label={title} value={value} choices={choices} onChange={select}>
			<fieldset className="min-w-0">
				<legend className="mb-2 text-sm font-semibold">{title}</legend>
				<div className="appearance-options">
					{choices.map((choice) => (
						<button key={choice} type="button" aria-pressed={value === choice} onClick={() => select(choice)}>
							{t(choice)}
						</button>
					))}
				</div>
			</fieldset>
		</WorkspaceChoice>
	);
}

function SceneLevel({
	field,
	label,
	value,
	max,
	disabled = false,
	unit,
	onChange,
}: {
	field: "chatVisibility" | "chatBlur";
	label: string;
	value: number;
	max: number;
	disabled?: boolean;
	unit: "px" | "%";
	onChange: (next: number) => void;
}) {
	function apply(next: number) {
		if (!disabled && Number.isInteger(next) && next >= 0 && next <= max) onChange(next);
	}
	return (
		<WorkspaceSetting
			field={field}
			label={label}
			value={value}
			max={max}
			min={0}
			disabled={disabled}
			saving={false}
			onChange={apply}
		>
			<label className="text-sm font-medium">
				{label}{" "}
				<span className="float-end text-muted-foreground tabular-nums">
					{value}
					{unit}
				</span>
				<input
					type="range"
					aria-label={label}
					className="block h-9 w-full cursor-pointer accent-primary"
					disabled={disabled}
					min={0}
					max={max}
					value={value}
					onChange={(event) => apply(event.target.valueAsNumber)}
				/>
			</label>
		</WorkspaceSetting>
	);
}

export function AppearanceSettings() {
	const { t, select, locale, failed, failedLanguage, choice } = useLanguage();

	const picker = useRef<HTMLInputElement>(null);
	const [error, setError] = useState("");
	const chime = useMutation({ mutationFn: playChime });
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
		themeSyncFailed,
		sync,
		setWallpaper,
		textSize,
		setTextSize,
		readingWidth,
		setReadingWidth,
		chatActivity,
		setChatActivity,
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
		downloadBlob(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }), "tome-theme.json");
	}

	return (
		<div className="max-w-2xl space-y-6">
			<div>
				<h1 className="text-2xl font-semibold tracking-tight">{t("Appearance")}</h1>
			</div>
			<section className="space-y-2 border-b border-border pb-5">
				<div className="flex items-center justify-between gap-4">
					<label htmlFor="sync-preferences" className="text-sm font-semibold">
						{t("Sync across my devices")}
					</label>
					<Switch
						id="sync-preferences"
						ariaLabel={t("Sync across my devices")}
						checked={sync.enabled}
						disabled={sync.busy}
						onCheckedChange={(value) => void sync.toggle(value)}
					/>
				</div>
				<p className="text-sm text-muted-foreground">
					{sync.legacy
						? t("Turn on sync to share this photo with your paired devices.")
						: t(
								"Sync appearance, language, layouts and shortcuts. Each device keeps its own open chat and drafts.",
							)}
				</p>
				{sync.failed && (
					<p role="alert" className="text-sm text-destructive">
						{t("Couldn’t sync preferences.")}{" "}
						<button type="button" onClick={sync.retry} className="underline">
							{t("Try again")}
						</button>
					</p>
				)}
			</section>
			<WorkspaceChoice
				field="language"
				label={t("Interface language")}
				value={choice}
				choices={["system", ...interfaceLanguages]}
				onChange={select}
			>
				<label className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4 text-sm font-medium">
					<span>{t("Interface language")}</span>
					<select
						className="min-h-10 max-w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
						value={choice}
						lang={locale}
						onChange={(e) => select(e.currentTarget.value)}
					>
						<option value="system">{t("Use device language")}</option>
						<option lang="en" value="en">
							English
						</option>
						{Object.entries(languagePacks).map(([tag, pack]) => (
							<option key={tag} lang={tag} value={tag}>
								{pack.name}
							</option>
						))}
					</select>
				</label>
			</WorkspaceChoice>
			{failed && (
				<div role="alert" className="flex flex-wrap items-center justify-between gap-2">
					<p className="text-sm text-destructive">
						{t("Couldn’t load {language}. You can continue in English.", { language: failedLanguage })}
					</p>
					<Button variant="outline" onClick={() => window.location.reload()}>
						{t("Reload tome")}
					</Button>
				</div>
			)}

			<ThemePicker />
			<section aria-label={t("Chat preview")} className="chat-preview rounded-2xl border border-border bg-card p-5">
				<WorkspaceBackdrop sample surface="chat" />
				<div className="flex items-center gap-2 text-sm font-semibold">
					<TomeMark size={24} />
					tome
				</div>
				<p data-chat-message="assistant" className="mt-3 text-conversation">
					{t("Your report is ready for review.")}
				</p>
				<div
					data-chat-message="user"
					className="mt-3 ms-auto w-fit rounded-2xl bg-accent px-4 py-2 text-conversation text-foreground"
				>
					{t("Show me the highlights.")}
				</div>
			</section>
			<div className="grid gap-5 @md:grid-cols-2">
				<SceneLevel
					field="chatVisibility"
					label={t("Workspace visibility")}
					value={chatVisibility}
					unit="%"
					max={100}
					onChange={setChatVisibility}
				/>
				<SceneLevel
					field="chatBlur"
					label={t("Workspace blur")}
					value={chatBlur}
					unit="px"
					max={16}
					disabled={!chatVisibility}
					onChange={setChatBlur}
				/>
			</div>
			<div className="grid gap-5 @xl:grid-cols-2">
				<Choice field="motion" title={t("Background motion")} choices={motions} value={motion} select={setMotion} />

				<div>
					<ManagedSetting field="theme">
						<WorkspaceChoice
							field="mode"
							label={t("Mode")}
							choices={modes.map((m) => m.id)}
							value={theme}
							onChange={setTheme}
						>
							<fieldset>
								<legend className="mb-2 text-sm font-semibold">{t("Mode")}</legend>
								<div className="appearance-options">
									{modes.map(({ id, label, icon }) => (
										<button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)}>
											<HugeiconsIcon icon={icon} size={16} />
											{t(label)}
										</button>
									))}
								</div>
							</fieldset>
						</WorkspaceChoice>
					</ManagedSetting>
					{themeSyncFailed && (
						<p className="mt-2 text-sm text-muted-foreground" role="status">
							{t("This mode changed here, but the host couldn’t save it. Select it again to retry.")}
						</p>
					)}
				</div>
			</div>
			<fieldset>
				<legend className="mb-2 text-sm font-semibold">{t("Theme colors")}</legend>
				<input
					aria-label={t("Theme name")}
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
						if (event.key === "Enter" && !isCompositionKey(event.nativeEvent)) event.currentTarget.blur();
					}}
				/>
				<div className="grid gap-2 @xs:grid-cols-2">
					{colorInput("light", t("Light accent"))}
					{colorInput("dark", t("Dark accent"))}
					{wallpaper === "Gradient" && (
						<>
							{colorInput("sky", t("Sky color"))}
							{colorInput("horizon", t("Horizon color"))}
						</>
					)}
				</div>
				<div className="mt-3 flex flex-wrap items-center gap-2">
					<input
						ref={picker}
						type="file"
						hidden
						accept=".json,application/json"
						aria-label={t("Theme file")}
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
								setError(
									t("Choose a small JSON theme with a name, hex colors and supported display settings."),
								);
							}
						}}
					/>
					{palette && (
						<button
							type="button"
							className="flex items-center gap-2 text-start text-sm font-medium wrap-anywhere"
							onClick={() => installPalette(null)}
						>
							<span className="size-5 shrink-0 rounded-full bg-primary" />
							{t("Remove {name}", { name: palette.name })}
						</button>
					)}
					<Button size="sm" variant="outline" onClick={() => picker.current?.click()}>
						{t("Import theme")}
					</Button>
					<Button size="sm" variant="outline" onClick={exportTheme}>
						{t("Export theme")}
					</Button>
					{error && (
						<p role="alert" className="text-sm text-destructive">
							{error}
						</p>
					)}
				</div>
			</fieldset>
			<div className="grid gap-5 @xl:grid-cols-2">
				<Choice field="font" title={t("Chat font")} choices={chatFonts} value={font} select={setFont} />
				<Choice
					field="bubbles"
					title={t("Message bubbles")}
					choices={bubbleStyles}
					value={bubbles}
					select={setBubbles}
				/>
				<Choice
					field="textSize"
					title={t("Chat text size")}
					choices={textSizes}
					value={textSize}
					select={setTextSize}
				/>
				<Choice
					field="readingWidth"
					title={t("Reading width")}
					choices={readingWidths}
					value={readingWidth}
					select={setReadingWidth}
				/>
				<Choice
					field="chatActivity"
					title={t("Chat activity")}
					choices={activityLevels}
					value={chatActivity}
					select={setChatActivity}
				/>
				<Choice
					field="sound"
					title={t("Reply sound")}
					choices={replySounds}
					value={sound}
					select={(next) => {
						setSound(next);
						if (next === "Chime") chime.mutate();
						else chime.reset();
					}}
				/>
				{sound === "Chime" && chime.data === false && (
					<p className="text-xs text-muted-foreground" role="status">
						{t("Sound is unavailable in this browser. Replies will still appear in chat.")}
					</p>
				)}
			</div>
			<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
				<details className="max-w-sm text-sm">
					<summary className="cursor-pointer font-medium">{t("Custom stylesheet")}</summary>
					<p className="mt-2 text-muted-foreground">
						{t(
							"Save appearance.css in the host data folder and reload. Remove the file to restore the built-in styles.",
						)}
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
						setChatActivity(activityLevels[0]);
						setFont(chatFonts[0]);
						setBubbles(bubbleStyles[0]);
						setMotion(motions[0]);
						chime.reset();
						setSound(replySounds[0]);
					}}
				>
					{t("Reset appearance")}
				</Button>
			</div>
		</div>
	);
}
