# `@tome/engine-sqlite` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/engine-sqlite/package.json).

Full-capability SQLite durable execution engine for standalone workflows and tome agents.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/engine-sqlite` | 14 | [Reference](index.md) |
| `@tome/engine-sqlite/node` | 4 | [Reference](node.md) |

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
	"./node": {
		"source": "./src/node.ts",
		"types": "./dist/node.d.ts",
		"import": "./dist/node.js",
		"default": "./dist/node.js"
	}
}
```
