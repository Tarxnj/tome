import { isBuiltin } from "node:module";
import { posix } from "node:path";
import * as ts from "typescript/unstable/ast";

export function moduleDependencies(source: ts.SourceFile) {
	const all = new Set<string>();
	const runtime = new Set<string>();
	let computed = false;
	function record(node: ts.Node | undefined, typeOnly = false) {
		if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
			all.add(node.text);
			if (!typeOnly) runtime.add(node.text);
		} else if (!typeOnly) {
			computed = true;
		}
	}
	function visit(node: ts.Node) {
		// With verbatimModuleSyntax, import { type T } still evaluates the module.
		if (ts.isImportDeclaration(node))
			record(node.moduleSpecifier, node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword);
		else if (ts.isExportDeclaration(node) && node.moduleSpecifier) record(node.moduleSpecifier, node.isTypeOnly);
		else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) record(node.argument.literal, true);
		else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference))
			record(node.moduleReference.expression, node.isTypeOnly);
		else if (ts.isCallExpression(node)) {
			const target = node.expression;
			if (target.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(target) && target.text === "require"))
				record(node.arguments[0]);
		}
		node.forEachChild(visit);
	}
	visit(source);
	return { all, runtime, computed };
}

export function importedPackage(specifier: string) {
	if (
		specifier.startsWith(".") ||
		specifier.startsWith("@/") ||
		isBuiltin(specifier) ||
		specifier === "cloudflare:workers"
	)
		return;
	return specifier
		.split("/")
		.slice(0, specifier.startsWith("@") ? 2 : 1)
		.join("/");
}

function workspaceLayer(file: string) {
	if (file.startsWith("web/src/")) return "web";
	if (file.startsWith("src/contracts/") || file.startsWith("tokens/src/")) return "shared";
	if (file.startsWith("src/") || file === "cli.ts") return "server";
	if (!file.startsWith("plugins/")) return;
	const folder = file.split("/")[2];
	return folder === "web" || folder === "server" ? folder : "shared";
}

function importLayer(file: string, specifier: string) {
	if (specifier.startsWith(".")) return workspaceLayer(posix.join(posix.dirname(file), specifier));
	if (specifier.startsWith("@/") || /^@tome\/web(?:\/|$)/.test(specifier)) return "web";
	if (isBuiltin(specifier) || /^@tome\/server(?:\/|$)/.test(specifier)) return "server";
	return undefined;
}

export function workspaceRuntimeViolation(file: string, specifier: string) {
	const source = workspaceLayer(file);
	const target = importLayer(file, specifier);
	if (source && target && source !== target && target !== "shared")
		return `${source} code cannot load ${target} code at runtime (${specifier})`;
	return undefined;
}
