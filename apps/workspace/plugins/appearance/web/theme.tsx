import { useManagedPolicy } from "@/lib/use-managed-policy";
import { useMutation } from "@tanstack/react-query";
import { watchColorScheme, preferredColorScheme } from "@tome/kit/web";
import { readPreference, writePreference } from "@/lib/device-preferences";
import {
	type AppearanceProposal,
	chatFonts,
	bubbleStyles,
	motions,
	replySounds,
	readingWidths,
	textSizes,
	type ThemeFile,
	ThemeFileSchema,
	type ThemePalette,
	ThemePaletteSchema,
	readSchema,
	type ThemePreference,
} from "@tome/shared";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { readableAccent, themeChanges } from "./theme-colors";
import { useWallpaperPhoto, wallpapers } from "./wallpaper";

function useDeviceChoice<T extends string>(key: string, choices: readonly [T, ...T[]], preview?: T) {
	const [value, setValue] = useState<T>(() => {
		const stored = readPreference(`tome.${key}`);
		return choices.find((choice) => choice === stored) ?? choices[0];
	});
	useEffect(() => {
		document.documentElement.dataset[key] = preview ?? value;
	}, [key, preview, value]);
	useEffect(() => {
		writePreference(`tome.${key}`, value);
	}, [key, value]);
	return [value, setValue] as const;
}

export const activityLevels = ["Standard", "Compact", "Summaries", "Expanded"] as const;

export const defaultChatScene = { chatVisibility: 65, chatBlur: 1 };
function useSceneLevel(key: keyof typeof defaultChatScene, max: number) {
	const storageKey = `tome.${key}`;
	const [value, setValue] = useState(() => {
		const saved = readPreference(storageKey);
		const level = Number(saved);
		if (saved && Number.isInteger(level) && level >= 0 && level <= max) return level;

		return defaultChatScene[key];
	});
	useEffect(() => {
		writePreference(storageKey, String(value));
	}, [storageKey, value]);
	return [value, setValue] as const;
}

const paletteKey = "tome.palette";
function readPalette() {
	try {
		return readSchema(ThemePaletteSchema, JSON.parse(readPreference(paletteKey) ?? "null"));
	} catch {
		return null;
	}
}
function useAppearance(preview?: AppearanceProposal) {
	const [palette, setPalette] = useState<ThemePalette | null>(readPalette);
	function installPalette(value: ThemePalette | null) {
		writePreference(paletteKey, value ? JSON.stringify(value) : null);
		setPalette(value);
	}
	useEffect(() => {
		const root = document.documentElement.style;
		const active = preview?.palette ?? palette;
		if (!active) return;
		root.setProperty("--ink", readableAccent(active.light, false));
		root.setProperty("--glow", readableAccent(active.dark, true));
		if (active.sky) root.setProperty("--sky", active.sky);
		if (active.horizon) root.setProperty("--horizon", active.horizon);
		return () => {
			root.removeProperty("--ink");
			root.removeProperty("--glow");
			root.removeProperty("--sky");
			root.removeProperty("--horizon");
		};
	}, [palette, preview?.palette]);
	const [textSize, setTextSize] = useDeviceChoice("chatSize", textSizes, preview?.textSize);
	const [readingWidth, setReadingWidth] = useDeviceChoice("chatWidth", readingWidths, preview?.readingWidth);
	const [motion, setMotion] = useDeviceChoice("motion", motions, preview?.motion);
	const [font, setFont] = useDeviceChoice("chatFont", chatFonts, preview?.font);
	const [bubbles, setBubbles] = useDeviceChoice("bubbles", bubbleStyles, preview?.bubbles);
	const [chatActivity, setChatActivity] = useDeviceChoice("chatActivity", activityLevels);
	const [sound, setSound] = useDeviceChoice("replySound", replySounds);
	const [selection, setWallpaper] = useDeviceChoice("wallpaper", wallpapers, preview?.wallpaper);
	const [chatVisibility, setChatVisibility] = useSceneLevel("chatVisibility", 100);
	const [chatBlur, setChatBlur] = useSceneLevel("chatBlur", 16);
	const { photo, savePhoto } = useWallpaperPhoto();
	const wallpaper = selection === "Photo" && !photo ? "Plain" : selection;
	return {
		motion,
		setMotion,
		font,
		setFont,
		bubbles,
		setBubbles,
		chatActivity,
		setChatActivity,
		sound,
		setSound,
		wallpaper,
		setWallpaper,
		chatVisibility,
		setChatVisibility,
		chatBlur,
		setChatBlur,
		photo,
		savePhoto,
		palette,
		installPalette,
		textSize,
		setTextSize,
		readingWidth,
		setReadingWidth,
	};
}

interface ThemeContextValue extends ReturnType<typeof useAppearance> {
	theme: ThemePreference;
	resolvedTheme: "light" | "dark";
	applyAppearance: (change: AppearanceProposal) => () => void;
	preview: AppearanceProposal | undefined;
	setPreview: (next?: AppearanceProposal) => void;
	deviceTheme: ThemePreference | null;
	setDeviceTheme: (next: ThemePreference | null) => void;
	themeSyncFailed: boolean;
	setTheme: (next: ThemePreference) => void;
	syncInitialTheme: (serverTheme: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const STORAGE_KEY = "tome.theme";

export function ThemeProvider({
	onPersist,
	children,
}: {
	onPersist: (theme: ThemePreference) => Promise<unknown>;
	children: ReactNode;
}) {
	const { policy, settings } = useManagedPolicy();
	const lockedTheme = policy?.workspace.theme?.locked ? settings?.theme : undefined;
	const [preview, setPreview] = useState<AppearanceProposal>();
	const appearance = useAppearance(preview);
	const [hostTheme, syncInitialTheme] = useState<ThemePreference>("dark");
	const [deviceTheme, setDeviceThemeState] = useState<ThemePreference | null>(() => {
		const stored = readPreference(STORAGE_KEY);
		return stored === "light" || stored === "dark" || stored === "system" ? stored : null;
	});

	const theme = lockedTheme ?? deviceTheme ?? hostTheme;
	const effectiveTheme = lockedTheme ?? preview?.theme ?? theme;
	const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">(() => preferredColorScheme(effectiveTheme));
	const {
		mutate: persist,
		isError,
		variables,
	} = useMutation({
		scope: { id: "theme" },
		mutationFn: onPersist,
	});

	useEffect(
		() =>
			watchColorScheme(effectiveTheme, (next) => {
				setResolvedTheme(next);
				document.documentElement.classList.toggle("dark", next === "dark");
				document.documentElement.style.colorScheme = next;
			}),
		[effectiveTheme],
	);

	const setDeviceTheme = useCallback(
		(next: ThemePreference | null) => {
			if (lockedTheme !== undefined) return;
			setDeviceThemeState(next);
			writePreference(STORAGE_KEY, next);
		},
		[lockedTheme],
	);
	const setTheme = useCallback(
		(next: ThemePreference) => {
			if (lockedTheme !== undefined) return;
			setDeviceTheme(next);
			persist(next);
		},
		[persist, setDeviceTheme, lockedTheme],
	);

	const applyAppearance = (change: AppearanceProposal) => {
		if (change.theme) setDeviceTheme(change.theme);
		if (change.wallpaper) appearance.setWallpaper(change.wallpaper);
		if (change.chatVisibility !== undefined) appearance.setChatVisibility(change.chatVisibility);
		if (change.chatBlur !== undefined) appearance.setChatBlur(change.chatBlur);
		if (change.palette) appearance.installPalette(change.palette);
		if (change.textSize) appearance.setTextSize(change.textSize);
		if (change.readingWidth) appearance.setReadingWidth(change.readingWidth);
		if (change.motion) appearance.setMotion(change.motion);
		if (change.font) appearance.setFont(change.font);
		if (change.bubbles) appearance.setBubbles(change.bubbles);
		if (change.sound) appearance.setSound(change.sound);
		return () => {
			if (change.theme) setDeviceTheme(deviceTheme);
			if (change.wallpaper) appearance.setWallpaper(appearance.wallpaper);
			if (change.chatVisibility !== undefined) appearance.setChatVisibility(appearance.chatVisibility);
			if (change.chatBlur !== undefined) appearance.setChatBlur(appearance.chatBlur);
			if (change.palette) appearance.installPalette(appearance.palette);
			if (change.textSize) appearance.setTextSize(appearance.textSize);
			if (change.readingWidth) appearance.setReadingWidth(appearance.readingWidth);
			if (change.motion) appearance.setMotion(appearance.motion);
			if (change.font) appearance.setFont(appearance.font);
			if (change.bubbles) appearance.setBubbles(appearance.bubbles);
			if (change.sound) appearance.setSound(appearance.sound);
		};
	};
	const value = {
		applyAppearance,
		preview,
		setPreview,
		deviceTheme,
		setDeviceTheme,
		theme,
		resolvedTheme,
		themeSyncFailed: isError && variables === theme,
		setTheme,
		syncInitialTheme,
		...appearance,
	};

	return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
	const theme = useContext(ThemeContext);
	if (!theme) throw new Error("useTheme requires a ThemeProvider");
	return theme;
}

export function useChatActivity() {
	const { chatActivity } = useTheme();
	return {
		compact: chatActivity === "Compact",
		summaries: chatActivity === "Summaries" || chatActivity === "Expanded",
		expanded: chatActivity === "Expanded",
	};
}

export function useDeviceTheme() {
	const { resolvedTheme, applyAppearance } = useTheme();
	return {
		resolvedTheme,
		applyTheme: (file: ThemeFile) => applyAppearance(themeChanges(readSchema(ThemeFileSchema, file))),
	};
}
