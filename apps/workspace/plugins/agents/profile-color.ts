export interface ProfileColor {
	id: string;
	label: string;
	color: string;
}

export const PROFILE_COLORS = [
	{
		id: "lavender",
		label: "Lavender",
		color: "#6366f1",
	},
	{
		id: "rose",
		label: "Rose",
		color: "#e11d48",
	},
	{
		id: "ocean",
		label: "Ocean",
		color: "#0284c7",
	},
	{
		id: "mint",
		label: "Mint",
		color: "#059669",
	},
	{
		id: "amber",
		label: "Amber",
		color: "#d97706",
	},
	{
		id: "coral",
		label: "Coral",
		color: "#ea580c",
	},
	{
		id: "orchid",
		label: "Orchid",
		color: "#a21caf",
	},
	{
		id: "slate",
		label: "Slate",
		color: "#475569",
	},
] as const satisfies readonly [ProfileColor, ...ProfileColor[]];

export function hashSeed(seed: string): number {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

export function profileColorFor(seed: string): ProfileColor {
	const exact = PROFILE_COLORS.find((palette) => palette.id === seed);
	if (exact) return exact;
	const index = hashSeed(seed || "tome") % PROFILE_COLORS.length;
	return PROFILE_COLORS[index] ?? PROFILE_COLORS[0];
}
