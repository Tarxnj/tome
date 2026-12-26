import { type Static, Type } from "typebox";

const text = (length: number) => Type.String({ minLength: 1, maxLength: length, pattern: "\\S" });
const strict = { additionalProperties: false };
const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
export const ReportDefinitionSchema = Type.Object(
	{
		name: text(100),
		profileId: text(128),
		days: Type.Enum([0, 7, 30, 90]),
		automatic: Type.Boolean(),
		contains: Type.String({ maxLength: 120, pattern: "^[^\\u0000]*$" }),
		code: text(16384),
	},
	strict,
);
export type ReportDefinition = Static<typeof ReportDefinitionSchema>;

export const ReportTableSchema = Type.Object(
	{
		columns: Type.Array(text(72), { minItems: 1, maxItems: 12, uniqueItems: true }),
		rows: Type.Array(
			Type.Array(Type.Union([Type.String({ maxLength: 512 }), Type.Number(), Type.Boolean(), Type.Null()]), {
				maxItems: 12,
			}),
			{ maxItems: 500 },
		),
	},
	strict,
);
export type ReportTable = Static<typeof ReportTableSchema>;
export const ReportSnapshotSchema = Type.Object(
	{
		at: Type.Integer(),
		chats: Type.Integer(),
		table: ReportTableSchema,
		revision: Type.Optional(revision),
		filters: Type.Optional(Type.Pick(ReportDefinitionSchema, ["days", "contains"], strict)),
	},
	strict,
);
export type ReportSnapshot = Static<typeof ReportSnapshotSchema>;
export const ReportSummarySchema = Type.Object(
	{
		id: Type.String(),
		name: Type.String(),
		automatic: Type.Boolean(),
		revision,
		updated: Type.Integer(),
		error: Type.Union([Type.String(), Type.Null()]),
	},
	strict,
);
export type ReportSummary = Static<typeof ReportSummarySchema>;
export const ReportDetailSchema = Type.Object(
	{
		...ReportSummarySchema.properties,
		definition: ReportDefinitionSchema,
		history: Type.Array(ReportSnapshotSchema),
	},
	strict,
);
export type ReportDetail = Static<typeof ReportDetailSchema>;
export const EditReportSchema = Type.Object({ revision, definition: ReportDefinitionSchema }, strict);
export const RunReportSchema = Type.Object({ revision }, strict);
