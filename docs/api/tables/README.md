# `@tome/tables` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/tables/package.json).

Typed application tables that share tome conversation and task transactions.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/tables` | 12 | [Reference](index.md) |
| `@tome/tables/package.json` | Package metadata | [Reference](package.json.md) |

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
	"./package.json": "./package.json"
}
```
