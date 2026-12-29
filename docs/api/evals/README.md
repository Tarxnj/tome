# `@tome/evals` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/evals/package.json).

Run graded trials across agent configurations and compare paired outcomes.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/evals` | 11 | [Reference](index.md) |
| `@tome/evals/package.json` | Package metadata | [Reference](package.json.md) |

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
