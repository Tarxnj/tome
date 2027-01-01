import { type Static, Type } from "typebox";
import { THEME_PREFERENCES } from "../workspace/contract.js";

const keys = Type.Array(Type.String({ minLength: 1, maxLength: 100 }), { uniqueItems: true });
const layout = Type.Object({
	pinned: keys,
	splitPercent: Type.Optional(Type.Integer({ minimum: 25, maximum: 75 })),
	panelSide: Type.Optional(Type.Enum(["left", "right", "top", "bottom"])),
	heightPercent: Type.Optional(Type.Integer({ minimum: 25, maximum: 65 })),
	widgets: keys,
	width: Type.Integer({ minimum: 340, maximum: 720 }),
});
export type WorkspaceLayout = Static<typeof layout>;
export const LayoutPreferencesSchema = Type.Object({
	current: layout,
	saved: Type.Array(Type.Object({ name: Type.String({ minLength: 1, maxLength: 48 }), layout })),
});

const hex = Type.String({ pattern: "^#[0-9a-fA-F]{6}$" });
const paletteFields = {
	name: Type.String({ minLength: 1, maxLength: 36, trim: true }),
	light: hex,
	dark: hex,
	sky: Type.Optional(hex),
	horizon: Type.Optional(hex),
};
export const ThemePaletteSchema = Type.Object(paletteFields, { additionalProperties: false });
export type ThemePalette = Static<typeof ThemePaletteSchema>;

export const textSizes = ["Regular", "Medium", "Large"] as const;
export const readingWidths = ["Standard", "Wide"] as const;
export const wallpaperTypes = ["Plain", "Nocturne", "Gradient"] as const;
export const motions = ["Drift", "Still", "Glow"] as const;
export const chatFonts = ["Sans", "Serif", "Mono"] as const;
export const bubbleStyles = ["Classic", "Both", "None"] as const;
export const replySounds = ["Off", "Chime"] as const;

const appearanceFields = {
	theme: Type.Optional(Type.Enum(THEME_PREFERENCES)),
	wallpaper: Type.Optional(
		Type.Enum(wallpaperTypes, {
			description:
				"Plain is the Black theme. Nocturne draws animated silver folds on black. Gradient uses the custom sky and horizon colors.",
		}),
	),
	chatVisibility: Type.Optional(
		Type.Integer({ minimum: 0, maximum: 100, description: "Chat background strength in percent. Zero hides it." }),
	),
	chatBlur: Type.Optional(
		Type.Integer({ minimum: 0, maximum: 16, description: "Blur in pixels applied only to the background in chat." }),
	),
	textSize: Type.Optional(Type.Enum(textSizes)),
	readingWidth: Type.Optional(Type.Enum(readingWidths)),
	motion: Type.Optional(Type.Enum(motions)),
	font: Type.Optional(Type.Enum(chatFonts)),
	bubbles: Type.Optional(Type.Enum(bubbleStyles)),
	sound: Type.Optional(Type.Enum(replySounds)),
};
export const ThemeFileSchema = Type.Object({ ...paletteFields, ...appearanceFields }, { additionalProperties: false });
export type ThemeFile = Static<typeof ThemeFileSchema>;
export const AppearanceProposalSchema = Type.Object(
	{
		...appearanceFields,
		palette: Type.Optional(ThemePaletteSchema),
		pinFirst: Type.Optional(
			Type.Array(Type.Enum(["chats", "files", "agents", "apps", "skills", "activity"]), {
				minItems: 1,
				uniqueItems: true,
				description: "Move these destinations to the front in order. Other pins stay in place.",
			}),
		),
	},
	{ additionalProperties: false, minProperties: 1 },
);
export type AppearanceProposal = Static<typeof AppearanceProposalSchema>;
