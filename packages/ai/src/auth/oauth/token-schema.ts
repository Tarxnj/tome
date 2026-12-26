import { Type } from "typebox";

export const tokenSchema = Type.Object({
	access_token: Type.String({ pattern: "\\S" }),
	refresh_token: Type.String({ pattern: "\\S" }),
	expires_in: Type.Number({ exclusiveMinimum: 0 }),
});
