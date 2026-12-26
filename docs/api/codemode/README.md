# `@tome/codemode` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/codemode/package.json).

Isolated JavaScript execution with tool calls.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/codemode` | 57 | [Reference](index.md) |
| `@tome/codemode/cloudflare` | 47 | [Reference](cloudflare.md) |
| `@tome/codemode/declarations` | 9 | [Reference](declarations.md) |
| `@tome/codemode/portable` | 43 | [Reference](portable.md) |
| `@tome/codemode/source` | 6 | [Reference](source.md) |
| `@tome/codemode/worker` | 0 | [Reference](worker.md) |

## Export conditions

The manifest defines the following export rules. Wildcard rules expand to the entrypoints listed above.

```json
{
	".": {
		"source": "./src/index.ts",
		"types": "./dist/index.d.ts",
		"import": "./dist/index.js"
	},
	"./source": {
		"source": "./src/source.ts",
		"types": "./dist/source.d.ts",
		"import": "./dist/source.js"
	},
	"./declarations": {
		"source": "./src/declarations.ts",
		"types": "./dist/declarations.d.ts",
		"import": "./dist/declarations.js"
	},
	"./portable": {
		"source": "./src/portable.ts",
		"types": "./dist/portable.d.ts",
		"import": "./dist/portable.js"
	},
	"./cloudflare": {
		"source": "./src/cloudflare.ts",
		"types": "./dist/cloudflare.d.ts",
		"import": "./dist/cloudflare.js"
	},
	"./worker": {
		"source": "./src/executors/worker.ts",
		"types": "./dist/executors/worker.d.ts",
		"import": "./dist/executors/worker.js"
	}
}
```
