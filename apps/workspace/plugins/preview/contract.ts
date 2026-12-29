import { Type, type Static } from "typebox";
const coordinate = Type.Integer({ minimum: 0, maximum: 1920 });
const delta = Type.Number({ minimum: -2000, maximum: 2000 });
const strict = { additionalProperties: false };
const viewportId = Type.Integer({ minimum: 1 });
const target = { viewportId: Type.Optional(viewportId) };
export const PreviewInputSchema = Type.Union([
	Type.Object({ action: Type.Literal("click"), ...target, x: coordinate, y: coordinate }, strict),
	Type.Object(
		{
			action: Type.Literal("scroll"),
			...target,
			x: coordinate,
			y: coordinate,
			delta,
			deltaX: Type.Optional(delta),
		},
		strict,
	),
	Type.Object({ action: Type.Literal("key"), ...target, key: Type.String({ minLength: 1, maxLength: 24 }) }, strict),
	Type.Object({ action: Type.Literal("text"), ...target, text: Type.String({ maxLength: 4096 }) }, strict),
]);
export type PreviewInput = Static<typeof PreviewInputSchema>;
const viewportMode = Type.Enum(["phone", "desktop"]);
const viewport = Type.Optional(viewportMode);
export const previewLimits = { minEdge: 120, maxWidth: 1920, maxHeight: 1200 } as const;
export const PreviewActionSchema = Type.Union([
	Type.Object(
		{ action: Type.Literal("start"), viewport, entry: Type.String({ minLength: 1, maxLength: 512 }) },
		strict,
	),
	Type.Object(
		{ action: Type.Literal("forward"), viewport, port: Type.Integer({ minimum: 1, maximum: 65535 }) },
		strict,
	),
	Type.Object({ action: Type.Enum(["stop", "reload", "desktop", "phone"]) }, strict),
	Type.Object(
		{
			action: Type.Literal("fit"),
			viewportId,
			width: Type.Integer({ minimum: previewLimits.minEdge, maximum: previewLimits.maxWidth }),
			height: Type.Integer({ minimum: previewLimits.minEdge, maximum: previewLimits.maxHeight }),
		},
		strict,
	),
	PreviewInputSchema,
]);
export type PreviewAction = Static<typeof PreviewActionSchema>;
export const AppFrameSchema = Type.Object({
	viewport: viewportMode,
	viewportId,
	title: Type.String(),
	image: Type.String(),
	error: Type.String(),
	width: Type.Number(),
	height: Type.Number(),
	version: Type.Number(),
});
export type AppFrame = Static<typeof AppFrameSchema>;

export const PreviewDraftSchema = Type.Object({
	entry: Type.Optional(Type.String()),
	filename: Type.String(),
	revision: Type.String(),
	attachmentId: Type.Optional(Type.String()),
});
export type PreviewDraft = Static<typeof PreviewDraftSchema>;

export function previewDraft({
	path,
	revision,
	attachmentId,
}: {
	path: string;
	revision: string;
	attachmentId?: string;
}): PreviewDraft {
	const filename = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
	return {
		filename,
		revision,
		...(attachmentId === undefined ? {} : { attachmentId }),
		...(/^(?:package\.json|.*\.html?)$/i.test(filename) ? { entry: path } : {}),
	};
}
