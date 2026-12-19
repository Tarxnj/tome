import type { ThemeFile } from "@tome/shared";

export const defaultPalette = { name: "tome", light: "#171717", dark: "#fafafa" };
export const gradientColors = { sky: "#19373b", horizon: "#407866" };

// Keep white text on light-mode buttons and dark text on dark-mode buttons legible.
export function readableAccent(hex: string, dark: boolean) {
	const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
	for (let step = 0; step <= 20; step++) {
		const rgb = channels.map((c) => Math.round(c + (((dark ? 255 : 0) - c) * step) / 20));
		const [r = 0, g = 0, b = 0] = rgb.map((c) => (c <= 10 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4));
		const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
		if (dark ? luminance >= 0.29 : luminance <= 0.165)
			return `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
	}
	return dark ? "#ffffff" : "#000000";
}

export function themeChanges({ name, light, dark, sky, horizon, ...preferences }: ThemeFile) {
	return { ...preferences, palette: { name, light, dark, ...(sky && { sky }), ...(horizon && { horizon }) } };
}
