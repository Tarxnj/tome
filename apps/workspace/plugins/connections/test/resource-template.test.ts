import { it, expect } from "vitest";
import { resourceTemplate } from "../web/resource-template.ts";

it("maps path, label, reserved, suffix and query fields to the address the app receives", () => {
	const entry = resourceTemplate("docs://{team}/guide{/page}{?team,tag,section}{#part}");
	expect(entry?.fields.filter((field) => field.required).map((field) => field.name)).toEqual(["team", "page"]);
	expect(entry?.address({ team: "Ada Kim", page: "API/?", tag: "01 + 02", part: "résumé" })).toBe(
		"docs://Ada%20Kim/guide/API%2F%3F?team=Ada%20Kim&tag=01%20%2B%2002#r%C3%A9sum%C3%A9",
	);
	expect(
		resourceTemplate("docs://host/{+path}{.type}{?q:1}")?.address({ path: "a/b", type: "md", q: "🌷 test" }),
	).toBe("docs://host/a/b.md?q=%F0%9F%8C%B7");
});

it("keeps fields literal and only sends inputs entered in this form", () => {
	const template = resourceTemplate("lookup://here{?name,constructor,__proto__}");
	expect(template?.address({})).toBe("lookup://here");
	expect(template?.address(Object.fromEntries([["__proto__", "ok"]]))).toBe("lookup://here?__proto__=ok");
});

it("stops malformed or oversized addresses before submitting", () => {
	for (const invalid of [
		"",
		"a".repeat(8193),
		"}",
		"bad{",
		"{x}}",
		"docs://{?x,,q}",
		"docs://{bad*foo}",
		"docs://{x:012}",
	])
		expect(resourceTemplate(invalid)).toBeUndefined();
	expect(resourceTemplate("docs://{value}{value}{value}")?.address({ value: "x".repeat(4096) })).toBeUndefined();
	expect(resourceTemplate("docs://{value}")?.address({ value: " ".repeat(4096) })).toBeUndefined();
});
