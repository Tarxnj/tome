import { Type, type Static } from "typebox";
const coordinate = Type.Integer({ minimum: 0, maximum: 1920 });
const strict = { additionalProperties: false };
export const PreviewInputSchema = Type.Union([
	Type.Object({ action: Type.Literal("click"), x: coordinate, y: coordinate }, strict),
	Type.Object(
		{
			action: Type.Literal("scroll"),
			x: coordinate,
			y: coordinate,
			delta: Type.Number({ minimum: -2000, maximum: 2000 }),
		},
		strict,
	),
	Type.Object({ action: Type.Literal("key"), key: Type.String({ minLength: 1, maxLength: 24 }) }, strict),
	Type.Object({ action: Type.Literal("text"), text: Type.String({ maxLength: 4096 }) }, strict),
]);
export type PreviewInput = Static<typeof PreviewInputSchema>;
export const PreviewActionSchema = Type.Union([
	Type.Object({ action: Type.Literal("start"), entry: Type.String({ minLength: 1, maxLength: 512 }) }, strict),
	Type.Object({ action: Type.Literal("forward"), port: Type.Integer({ minimum: 1, maximum: 65535 }) }, strict),
	Type.Object({ action: Type.Enum(["stop", "reload", "desktop", "phone"]) }, strict),
	PreviewInputSchema,
]);
export type PreviewAction = Static<typeof PreviewActionSchema>;
export const AppFrameSchema = Type.Object({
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
