# `@tome/core` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/core/package.json).

Durable engine factories, workflows, checkpoints, activity deadlines and scheduling contracts.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/core` | 2 | [Reference](index.md) |
| `@tome/core/engine` | 133 | [Reference](engine.md) |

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
	"./engine": {
		"source": "./src/engine/index.ts",
		"types": "./dist/engine/index.d.ts",
		"import": "./dist/engine/index.js",
		"default": "./dist/engine/index.js"
	}
}
```
