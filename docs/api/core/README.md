# `@tome/core` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/core/package.json).

Shared contexts, engine contracts, JSON utilities, bounded output buffers, native watches, and SQLite adapters.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/core` | 35 | [Reference](index.md) |
| `@tome/core/context` | 14 | [Reference](context.md) |
| `@tome/core/engine` | 108 | [Reference](engine.md) |
| `@tome/core/host` | 8 | [Reference](host.md) |
| `@tome/core/json` | 9 | [Reference](json.md) |
| `@tome/core/observation` | 11 | [Reference](observation.md) |
| `@tome/core/output` | 20 | [Reference](output.md) |
| `@tome/core/sqlite` | 12 | [Reference](sqlite.md) |
| `@tome/core/sqlite/cloudflare` | 3 | [Reference](sqlite/cloudflare.md) |
| `@tome/core/sqlite/expo` | 2 | [Reference](sqlite/expo.md) |
| `@tome/core/sqlite/jsonl/node` | 2 | [Reference](sqlite/jsonl/node.md) |
| `@tome/core/sqlite/node` | 8 | [Reference](sqlite/node.md) |
| `@tome/core/watch` | 6 | [Reference](watch.md) |

## Export conditions

The manifest defines the following export rules. Wildcard rules expand to the entrypoints listed above.

```json
{
	".": {
		"source": "./src/index.ts",
		"types": "./dist/index.d.ts",
		"import": "./dist/index.js"
	},
	"./context": {
		"source": "./src/context/index.ts",
		"types": "./dist/context/index.d.ts",
		"import": "./dist/context/index.js"
	},
	"./engine": {
		"source": "./src/engine/index.ts",
		"types": "./dist/engine/index.d.ts",
		"import": "./dist/engine/index.js"
	},
	"./json": {
		"source": "./src/json.ts",
		"types": "./dist/json.d.ts",
		"import": "./dist/json.js"
	},
	"./watch": {
		"source": "./src/watch.ts",
		"types": "./dist/watch.d.ts",
		"import": "./dist/watch.js"
	},
	"./observation": {
		"source": "./src/observation.ts",
		"types": "./dist/observation.d.ts",
		"import": "./dist/observation.js"
	},
	"./output": {
		"source": "./src/output.ts",
		"types": "./dist/output.d.ts",
		"import": "./dist/output.js"
	},
	"./sqlite": {
		"source": "./src/sqlite/index.ts",
		"types": "./dist/sqlite/index.d.ts",
		"import": "./dist/sqlite/index.js"
	},
	"./sqlite/node": {
		"source": "./src/sqlite/node.ts",
		"types": "./dist/sqlite/node.d.ts",
		"import": "./dist/sqlite/node.js"
	},
	"./sqlite/expo": {
		"source": "./src/sqlite/expo.ts",
		"types": "./dist/sqlite/expo.d.ts",
		"import": "./dist/sqlite/expo.js"
	},
	"./sqlite/cloudflare": {
		"source": "./src/sqlite/cloudflare.ts",
		"types": "./dist/sqlite/cloudflare.d.ts",
		"import": "./dist/sqlite/cloudflare.js"
	},
	"./sqlite/jsonl/node": {
		"source": "./src/sqlite/jsonl/node.ts",
		"types": "./dist/sqlite/jsonl/node.d.ts",
		"import": "./dist/sqlite/jsonl/node.js"
	},
	"./host": {
		"source": "./src/host.ts",
		"types": "./dist/host.d.ts",
		"import": "./dist/host.js"
	}
}
```
