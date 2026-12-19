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
