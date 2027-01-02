import { AgentIdSchema } from "../agents/contract.js";
import { type Static, Type } from "typebox";
import { THEME_PREFERENCES, maxShortcutBindings } from "../workspace/contract.js";

const keys = Type.Array(Type.String({ minLength: 1, maxLength: 100 }), { uniqueItems: true });
const layout = Type.Object(
	{
		pinned: keys,
		splitPercent: Type.Optional(Type.Integer({ minimum: 25, maximum: 75 })),
		panelSide: Type.Optional(Type.Enum(["left", "right", "top", "bottom"])),
		heightPercent: Type.Optional(Type.Integer({ minimum: 25, maximum: 65 })),
		widgets: keys,
		width: Type.Integer({ minimum: 340, maximum: 720 }),
	},
	{ additionalProperties: false },
);
export type WorkspaceLayout = Static<typeof layout>;
export const LayoutPreferencesSchema = Type.Object(
	{
		current: layout,
		saved: Type.Array(
			Type.Object({ name: Type.String({ minLength: 1, maxLength: 48 }), layout }, { additionalProperties: false }),
		),
	},
	{ additionalProperties: false },
);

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

export const activityLevels = ["Standard", "Compact", "Summaries", "Expanded"] as const;
export const openingPanels = ["preview", "files", "activity", "notes"] as const;
export const photoTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export const maxPhotoBytes = 12 * 1024 * 1024;
export const wallpapers = [...wallpaperTypes, "Photo"] as const;
export const ProjectDisplaySchema = Type.Object(
	{
		layout: Type.Optional(Type.String({ minLength: 1, maxLength: 48 })),
		adjustments: Type.Optional(Type.Partial(layout)),
		panel: Type.Optional(Type.Enum(openingPanels)),
	},
	{ additionalProperties: false },
);
const binding = Type.String({ minLength: 1, maxLength: 64 });
const shortcutId = Type.String({ pattern: "^[a-zA-Z][a-zA-Z0-9]{0,63}$" });
const preferences = {
	...appearanceFields,
	theme: Type.Optional(Type.Union([Type.Enum(THEME_PREFERENCES), Type.Null()])),
	wallpaper: Type.Optional(Type.Enum(wallpapers)),
	chatActivity: Type.Optional(Type.Enum(activityLevels)),
	palette: Type.Optional(Type.Union([ThemePaletteSchema, Type.Null()])),
	language: Type.Optional(Type.Enum(["system", "en", "ar", "de", "es", "fr", "ja", "ko", "zh-Hans", "zh-Hant"])),
	layout: Type.Optional(LayoutPreferencesSchema),
	shortcuts: Type.Optional(
		Type.Record(
			shortcutId,
			Type.Union([Type.Null(), binding, Type.Array(binding, { minItems: 1, maxItems: maxShortcutBindings })]),
			{ additionalProperties: false },
		),
	),
	projects: Type.Optional(Type.Record(AgentIdSchema, ProjectDisplaySchema, { additionalProperties: false })),
};
export const InterfacePreferencesSchema = Type.Object(preferences, { additionalProperties: false });
export type InterfacePreferences = Static<typeof InterfacePreferencesSchema>;
export const PreferenceChangeSchema = Type.Object(
	{
		initialize: Type.Optional(Type.Boolean()),
		changes: Type.Object(
			{
				...preferences,
				projects: Type.Optional(
					Type.Record(AgentIdSchema, Type.Union([ProjectDisplaySchema, Type.Null()]), {
						additionalProperties: false,
					}),
				),
			},
			{ additionalProperties: false },
		),
	},
	{ additionalProperties: false },
);
export type PreferenceChanges = Static<typeof PreferenceChangeSchema>["changes"];
export const PreferenceSnapshotSchema = Type.Object(
	{
		revision: Type.Integer({ minimum: 0 }),
		preferences: InterfacePreferencesSchema,
		photoId: Type.Union([Type.String(), Type.Null()]),
	},
	{ additionalProperties: false },
);
export type PreferenceSnapshot = Static<typeof PreferenceSnapshotSchema>;
