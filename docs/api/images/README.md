# `@tome/images` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/images/package.json).

Image format detection, EXIF orientation, model-limit resizing, and Photon WASM processors for Node and Cloudflare.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/images` | 20 | [Reference](index.md) |
| `@tome/images/cloudflare` | 1 | [Reference](cloudflare.md) |
| `@tome/images/node` | 2 | [Reference](node.md) |
| `@tome/images/package.json` | Package metadata | [Reference](package.json.md) |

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
	},
	"./cloudflare": {
		"source": "./src/cloudflare.ts",
		"types": "./dist/cloudflare.d.ts",
		"import": "./dist/cloudflare.js",
		"default": "./dist/cloudflare.js"
	},
	"./package.json": "./package.json"
}
```
