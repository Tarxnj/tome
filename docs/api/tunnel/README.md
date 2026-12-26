# `@tome/tunnel` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/tunnel/package.json).

A self-hosted gateway and reconnecting Node.js client for private services.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/tunnel` | 16 | [Reference](index.md) |
| `@tome/tunnel/cli` | 1 | [Reference](cli.md) |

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
	"./cli": {
		"source": "./src/cli.ts",
		"types": "./dist/cli.d.ts",
		"import": "./dist/cli.js",
		"default": "./dist/cli.js"
	}
}
```
