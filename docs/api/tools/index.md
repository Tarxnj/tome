# `@tome/tools`

[Package reference](README.md)

Source: [`packages/tools/src/index.ts`](../../../packages/tools/src/index.ts).

60 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`BashExecution`](../declarations/tools/coding/shell.md#symbol-bashexecution) | type | interface | `BashExecution` |
| [`BashPrepare`](../declarations/tools/coding/shell.md#symbol-bashprepare) | type | type | `BashPrepare` |
| [`BashToolInput`](../declarations/tools/coding/shell.md#symbol-bashtoolinput) | type | type | `BashToolInput` |
| [`BashToolOptions`](../declarations/tools/coding/shell.md#symbol-bashtooloptions) | type | interface | `BashToolOptions` |
| [`CODEMODE_MODULE_VERSION`](../declarations/tools/codemode/execute-code.md#symbol-codemode_module_version) | runtime | value | `CODEMODE_MODULE_VERSION` |
| [`CODEMODE_STORE_STATE_NS`](../declarations/tools/codemode/execute-code.md#symbol-codemode_store_state_ns) | runtime | value | `CODEMODE_STORE_STATE_NS` |
| [`CODEMODE_TOOL_NAME`](../declarations/tools/codemode/execute-code.md#symbol-codemode_tool_name) | runtime | value | `CODEMODE_TOOL_NAME` |
| [`CodemodeGlobal`](../declarations/tools/codemode/execute-code.md#symbol-codemodeglobal) | type | type | `CodemodeGlobal` |
| [`CodemodeNestedCall`](../declarations/tools/codemode/script-history.md#symbol-codemodenestedcall) | type | type | `CodemodeNestedCall` |
| [`CodemodeToolDetails`](../declarations/tools/codemode/script-history.md#symbol-codemodetooldetails) | type | type | `CodemodeToolDetails` |
| [`CodemodeToolInput`](../declarations/tools/codemode/execute-code.md#symbol-codemodetoolinput) | type | type | `CodemodeToolInput` |
| [`CodemodeToolOptions`](../declarations/tools/codemode/execute-code.md#symbol-codemodetooloptions) | type | type | `CodemodeToolOptions` |
| [`CodingTools`](../declarations/tools/coding/index.md#symbol-codingtools) | runtime | value | `CodingTools` |
| [`DEFAULT_CODEMODE_INLINE_BUDGET`](../declarations/tools/codemode/tool-catalog.md#symbol-default_codemode_inline_budget) | runtime | value | `DEFAULT_CODEMODE_INLINE_BUDGET` |
| [`DEFAULT_IMAGE_LIMITS`](../declarations/images/processor.md#symbol-default_image_limits) | runtime | value | `DEFAULT_IMAGE_LIMITS` |
| [`DEFAULT_TOOL_SEARCH_LIMIT`](../declarations/tools/search/tool-search.md#symbol-default_tool_search_limit) | runtime | value | `DEFAULT_TOOL_SEARCH_LIMIT` |
| [`DiscoverySelector`](../declarations/tools/codemode/tool-catalog.md#symbol-discoveryselector) | type | type | `DiscoverySelector` |
| [`EditToolDetails`](../declarations/tools/coding/edit.md#symbol-edittooldetails) | type | type | `EditToolDetails` |
| [`EditToolInput`](../declarations/tools/coding/edit.md#symbol-edittoolinput) | type | type | `EditToolInput` |
| [`FileToolOptions`](../declarations/tools/coding/tool-paths.md#symbol-filetooloptions) | type | interface | `FileToolOptions` |
| [`FindToolInput`](../declarations/tools/coding/file-search.md#symbol-findtoolinput) | type | type | `FindToolInput` |
| [`FittedImage`](../declarations/images/fit.md#symbol-fittedimage) | type | type | `FittedImage` |
| [`FittedImages`](../declarations/images/fit.md#symbol-fittedimages) | type | type | `FittedImages` |
| [`GrepToolInput`](../declarations/tools/coding/file-search.md#symbol-greptoolinput) | type | type | `GrepToolInput` |
| [`ImageLimits`](../declarations/images/processor.md#symbol-imagelimits) | type | type | `ImageLimits` |
| [`ImageProcessor`](../declarations/images/processor.md#symbol-imageprocessor) | type | type | `ImageProcessor` |
| [`LsToolInput`](../declarations/tools/coding/file-search.md#symbol-lstoolinput) | type | type | `LsToolInput` |
| [`PowerShellToolInput`](../declarations/tools/coding/shell.md#symbol-powershelltoolinput) | type | type | `PowerShellToolInput` |
| [`PowerShellToolOptions`](../declarations/tools/coding/shell.md#symbol-powershelltooloptions) | type | interface | `PowerShellToolOptions` |
| [`PreparedImage`](../declarations/images/processor.md#symbol-preparedimage) | type | type | `PreparedImage` |
| [`ReadOnlyTools`](../declarations/tools/coding/index.md#symbol-readonlytools) | runtime | value | `ReadOnlyTools` |
| [`ReadToolDetails`](../declarations/tools/coding/read.md#symbol-readtooldetails) | type | type | `ReadToolDetails` |
| [`ReadToolInput`](../declarations/tools/coding/read.md#symbol-readtoolinput) | type | type | `ReadToolInput` |
| [`ReadToolOptions`](../declarations/tools/coding/read.md#symbol-readtooloptions) | type | type | `ReadToolOptions` |
| [`SearchDocument`](../declarations/tools/search/rank-tools.md#symbol-searchdocument) | type | type | `SearchDocument` |
| [`TOOL_SEARCH_TOOL_NAME`](../declarations/tools/search/tool-search.md#symbol-tool_search_tool_name) | runtime | value | `TOOL_SEARCH_TOOL_NAME` |
| [`ToolSearchToolDetails`](../declarations/tools/search/tool-search.md#symbol-toolsearchtooldetails) | type | type | `ToolSearchToolDetails` |
| [`WriteToolInput`](../declarations/tools/coding/write.md#symbol-writetoolinput) | type | type | `WriteToolInput` |
| [`createBashTool`](../declarations/tools/coding/shell.md#symbol-createbashtool) | runtime | function | `createBashTool` |
| [`createCodemodeExtension`](../declarations/tools/codemode/execute-code.md#symbol-createcodemodeextension) | runtime | function | `createCodemodeExtension` |
| [`createCodemodeTool`](../declarations/tools/codemode/execute-code.md#symbol-createcodemodetool) | runtime | function | `createCodemodeTool` |
| [`createCodingTools`](../declarations/tools/coding/index.md#symbol-createcodingtools) | runtime | function | `createCodingTools` |
| [`createEditTool`](../declarations/tools/coding/edit.md#symbol-createedittool) | runtime | function | `createEditTool` |
| [`createFindTool`](../declarations/tools/coding/file-search.md#symbol-createfindtool) | runtime | function | `createFindTool` |
| [`createFitImagesExtension`](../declarations/tools/images/index.md#symbol-createfitimagesextension) | runtime | function | `createFitImagesExtension` |
| [`createGrepTool`](../declarations/tools/coding/file-search.md#symbol-creategreptool) | runtime | function | `createGrepTool` |
| [`createLsTool`](../declarations/tools/coding/file-search.md#symbol-createlstool) | runtime | function | `createLsTool` |
| [`createPowerShellTool`](../declarations/tools/coding/shell.md#symbol-createpowershelltool) | runtime | function | `createPowerShellTool` |
| [`createReadOnlyTools`](../declarations/tools/coding/index.md#symbol-createreadonlytools) | runtime | function | `createReadOnlyTools` |
| [`createReadTool`](../declarations/tools/coding/read.md#symbol-createreadtool) | runtime | function | `createReadTool` |
| [`createToolSearchExtension`](../declarations/tools/search/tool-search.md#symbol-createtoolsearchextension) | runtime | function | `createToolSearchExtension` |
| [`createToolSearchTool`](../declarations/tools/search/tool-search.md#symbol-createtoolsearchtool) | runtime | function | `createToolSearchTool` |
| [`createWriteTool`](../declarations/tools/coding/write.md#symbol-createwritetool) | runtime | function | `createWriteTool` |
| [`describeApi`](../declarations/tools/codemode/tool-catalog.md#symbol-describeapi) | runtime | function | `describeApi` |
| [`discoveryCatalog`](../declarations/tools/codemode/tool-catalog.md#symbol-discoverycatalog) | runtime | function | `discoveryCatalog` |
| [`fitImage`](../declarations/images/fit.md#symbol-fitimage) | runtime | function | `fitImage` |
| [`fitImages`](../declarations/images/fit.md#symbol-fitimages) | runtime | function | `fitImages` |
| [`imageLimits`](../declarations/images/processor.md#symbol-imagelimits-1) | runtime | function | `imageLimits` |
| [`namespacesOf`](../declarations/tools/codemode/tool-catalog.md#symbol-namespacesof) | runtime | function | `namespacesOf` |
| [`rankDocuments`](../declarations/tools/search/rank-tools.md#symbol-rankdocuments) | runtime | function | `rankDocuments` |
