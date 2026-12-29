# `@tome/environments` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/environments/package.json).

Pure TypeScript ExecutionEnv contract, NodeExecutionEnv, and environment conformance suite.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/environments` | 44 | [Reference](index.md) |
| `@tome/environments/conformance` | 9 | [Reference](conformance.md) |
| `@tome/environments/node` | 22 | [Reference](node.md) |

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
		"source": "./src/node/index.ts",
		"types": "./dist/node/index.d.ts",
		"import": "./dist/node/index.js",
		"default": "./dist/node/index.js"
	},
	"./conformance": {
		"source": "./src/conformance/index.ts",
		"types": "./dist/conformance/index.d.ts",
		"import": "./dist/conformance/index.js",
		"default": "./dist/conformance/index.js"
	}
}
```
