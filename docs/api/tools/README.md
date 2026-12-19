# `@tome/tools` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/tools/package.json).

Built-in agent tool extensions for coding workspaces, deferred tool search, QuickJS codemode, and model image fitting.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/tools` | 51 | [Reference](index.md) |
| `@tome/tools/codemode` | 15 | [Reference](codemode.md) |
| `@tome/tools/coding` | 24 | [Reference](coding.md) |
| `@tome/tools/images` | 5 | [Reference](images.md) |
| `@tome/tools/package.json` | Package metadata | [Reference](package.json.md) |
| `@tome/tools/search` | 7 | [Reference](search.md) |

## Export conditions

The manifest defines the following export rules. Wildcard rules expand to the entrypoints listed above.

```json
{
	".": {
		"source": "./src/index.ts",
		"types": "./dist/index.d.ts",
		"import": "./dist/index.js",
		"default": "./dist/index.js"
	},
	"./coding": {
		"source": "./src/coding/index.ts",
		"types": "./dist/coding/index.d.ts",
		"import": "./dist/coding/index.js",
		"default": "./dist/coding/index.js"
	},
	"./search": {
		"source": "./src/search/index.ts",
		"types": "./dist/search/index.d.ts",
		"import": "./dist/search/index.js",
		"default": "./dist/search/index.js"
	},
	"./codemode": {
		"source": "./src/codemode/index.ts",
		"types": "./dist/codemode/index.d.ts",
		"import": "./dist/codemode/index.js",
		"default": "./dist/codemode/index.js"
	},
	"./images": {
		"source": "./src/images/index.ts",
		"types": "./dist/images/index.d.ts",
		"import": "./dist/images/index.js",
		"default": "./dist/images/index.js"
	},
	"./package.json": "./package.json"
}
```
