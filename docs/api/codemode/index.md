# `@tome/codemode`

[Package reference](README.md)

Source: [`packages/codemode/src/index.ts`](../../../packages/codemode/src/index.ts).

58 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`CODEMODE_OPTIONS_PREFIX`](../declarations/codemode/source.md#symbol-codemode_options_prefix) | runtime | value | `CODEMODE_OPTIONS_PREFIX` |
| [`CODEMODE_SOURCE_GRAMMAR`](../declarations/codemode/source.md#symbol-codemode_source_grammar) | runtime | value | `CODEMODE_SOURCE_GRAMMAR` |
| [`CodemodeCall`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodecall) | type | interface | `CodemodeCall` |
| [`CodemodeCallStatus`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodecallstatus) | type | type | `CodemodeCallStatus` |
| [`CodemodeDeclaredGlobal`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodedeclaredglobal) | type | interface | `CodemodeDeclaredGlobal` |
| [`CodemodeDeclaredTool`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodedeclaredtool) | type | interface | `CodemodeDeclaredTool` |
| [`CodemodeDuring`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodeduring) | type | interface | `CodemodeDuring` |
| [`CodemodeError`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodeerror) | type | interface | `CodemodeError` |
| [`CodemodeErrorKind`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodeerrorkind) | type | type | `CodemodeErrorKind` |
| [`CodemodeExecuteOptions`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodeexecuteoptions) | type | interface | `CodemodeExecuteOptions` |
| [`CodemodeHostCall`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodehostcall) | type | interface | `CodemodeHostCall` |
| [`CodemodeJsonSchema`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodejsonschema) | type | type | `CodemodeJsonSchema` |
| [`CodemodeOutcome`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodeoutcome) | type | type | `CodemodeOutcome` |
| [`CodemodeOutputItem`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodeoutputitem) | type | type | `CodemodeOutputItem` |
| [`CodemodeRemote`](../declarations/codemode/executors/remote.md#symbol-codemoderemote) | type | interface | `CodemodeRemote` |
| [`CodemodeRemoteExchange`](../declarations/codemode/executors/remote.md#symbol-codemoderemoteexchange) | type | type | `CodemodeRemoteExchange` |
| [`CodemodeRemoteMessage`](../declarations/codemode/executors/remote.md#symbol-codemoderemotemessage) | type | type | `CodemodeRemoteMessage` |
| [`CodemodeRemoteReply`](../declarations/codemode/executors/remote.md#symbol-codemoderemotereply) | type | type | `CodemodeRemoteReply` |
| [`CodemodeRemoteRequest`](../declarations/codemode/executors/remote.md#symbol-codemoderemoterequest) | type | interface | `CodemodeRemoteRequest` |
| [`CodemodeResult`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemoderesult) | type | type | `CodemodeResult` |
| [`CodemodeRun`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemoderun) | type | interface | `CodemodeRun` |
| [`CodemodeRunOptions`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemoderunoptions) | type | interface | `CodemodeRunOptions` |
| [`CodemodeSandbox`](../declarations/codemode/node.md#symbol-codemodesandbox) | runtime, type | class | `CodemodeSandbox` |
| [`CodemodeSandboxBase`](../declarations/codemode/vm-execution.md#symbol-codemodesandboxbase) | runtime, type | class | `CodemodeSandboxBase` |
| [`CodemodeSandboxBaseOptions`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodesandboxbaseoptions) | type | interface | `CodemodeSandboxBaseOptions` |
| [`CodemodeSandboxOptions`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodesandboxoptions) | type | interface | `CodemodeSandboxOptions` |
| [`CodemodeServeOptions`](../declarations/codemode/executors/remote.md#symbol-codemodeserveoptions) | type | interface | `CodemodeServeOptions` |
| [`CodemodeSourceError`](../declarations/codemode/source.md#symbol-codemodesourceerror) | runtime, type | class | `CodemodeSourceError` |
| [`CodemodeSourceOptions`](../declarations/codemode/source.md#symbol-codemodesourceoptions) | type | interface | `CodemodeSourceOptions` |
| [`CodemodeStoreWrites`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodestorewrites) | type | interface | `CodemodeStoreWrites` |
| [`CodemodeTool`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodetool) | type | interface | `CodemodeTool` |
| [`CodemodeToolContext`](../declarations/codemode/sandbox/sandbox-types.md#symbol-codemodetoolcontext) | type | interface | `CodemodeToolContext` |
| [`CodemodeWasmModule`](../declarations/codemode/sandbox/load-wasm.md#symbol-codemodewasmmodule) | type | type | `CodemodeWasmModule` |
| [`DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES`](../declarations/codemode/vm-execution.md#symbol-default_codemode_memory_limit_bytes) | runtime | value | `DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES` |
| [`DEFAULT_CODEMODE_TIMEOUT_MS`](../declarations/codemode/vm-execution.md#symbol-default_codemode_timeout_ms) | runtime | value | `DEFAULT_CODEMODE_TIMEOUT_MS` |
| [`DEFAULT_INPUT_SCHEMA_MAX_CHARS`](../declarations/codemode/declarations.md#symbol-default_input_schema_max_chars) | runtime | value | `DEFAULT_INPUT_SCHEMA_MAX_CHARS` |
| [`DEFAULT_INTERRUPT_BUDGET`](../declarations/codemode/executors/inline.md#symbol-default_interrupt_budget) | runtime | value | `DEFAULT_INTERRUPT_BUDGET` |
| [`InlineCodemodeSandbox`](../declarations/codemode/executors/inline.md#symbol-inlinecodemodesandbox) | runtime, type | class | `InlineCodemodeSandbox` |
| [`InlineCodemodeSandboxOptions`](../declarations/codemode/executors/inline.md#symbol-inlinecodemodesandboxoptions) | type | interface | `InlineCodemodeSandboxOptions` |
| [`MAX_OUTPUT_CHARS`](../declarations/codemode/sandbox/globals.md#symbol-max_output_chars) | runtime | value | `MAX_OUTPUT_CHARS` |
| [`MAX_OUTPUT_ITEMS`](../declarations/codemode/sandbox/globals.md#symbol-max_output_items) | runtime | value | `MAX_OUTPUT_ITEMS` |
| [`MAX_STORE_TOTAL_CHARS`](../declarations/codemode/sandbox/globals.md#symbol-max_store_total_chars) | runtime | value | `MAX_STORE_TOTAL_CHARS` |
| [`MAX_STORE_VALUE_CHARS`](../declarations/codemode/sandbox/globals.md#symbol-max_store_value_chars) | runtime | value | `MAX_STORE_VALUE_CHARS` |
| [`ParsedCodemodeSource`](../declarations/codemode/source.md#symbol-parsedcodemodesource) | type | interface | `ParsedCodemodeSource` |
| [`RemoteCodemodeSandbox`](../declarations/codemode/executors/remote.md#symbol-remotecodemodesandbox) | runtime, type | class | `RemoteCodemodeSandbox` |
| [`RemoteCodemodeSandboxOptions`](../declarations/codemode/executors/remote.md#symbol-remotecodemodesandboxoptions) | type | interface | `RemoteCodemodeSandboxOptions` |
| [`RenderDeclarationsOptions`](../declarations/codemode/declarations.md#symbol-renderdeclarationsoptions) | type | interface | `RenderDeclarationsOptions` |
| [`codemodeLimits`](../declarations/codemode/vm-execution.md#symbol-codemodelimits) | runtime | function | `codemodeLimits` |
| [`loadQuickJSWasm`](../declarations/codemode/sandbox/load-wasm.md#symbol-loadquickjswasm) | runtime | function | `loadQuickJSWasm` |
| [`parseCodemodeSource`](../declarations/codemode/source.md#symbol-parsecodemodesource) | runtime | function | `parseCodemodeSource` |
| [`renderDeclarations`](../declarations/codemode/declarations.md#symbol-renderdeclarations) | runtime | function | `renderDeclarations` |
| [`renderToolOutputType`](../declarations/codemode/declarations.md#symbol-rendertooloutputtype) | runtime | function | `renderToolOutputType` |
| [`renderToolSample`](../declarations/codemode/declarations.md#symbol-rendertoolsample) | runtime | function | `renderToolSample` |
| [`renderToolSignature`](../declarations/codemode/declarations.md#symbol-rendertoolsignature) | runtime | function | `renderToolSignature` |
| [`resolveSchemaRef`](../declarations/codemode/declarations.md#symbol-resolveschemaref) | runtime | function | `resolveSchemaRef` |
| [`schemaToType`](../declarations/codemode/declarations.md#symbol-schematotype) | runtime | function | `schemaToType` |
| [`serveCodemodeRemote`](../declarations/codemode/executors/remote.md#symbol-servecodemoderemote) | runtime | function | `serveCodemodeRemote` |
| [`toCodemodeIdentifier`](../declarations/codemode/identifier.md#symbol-tocodemodeidentifier) | runtime | function | `toCodemodeIdentifier` |
