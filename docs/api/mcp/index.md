# `@tome/mcp`

[Package reference](README.md)

Source: [`packages/mcp/src/index.ts`](../../../packages/mcp/src/index.ts).

59 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`CreateMcpExtensionOptions`](../declarations/mcp/mcp-extension.md#symbol-createmcpextensionoptions) | type | type | `CreateMcpExtensionOptions` |
| [`HttpMcpTransport`](../declarations/mcp/transports.md#symbol-httpmcptransport) | runtime, type | class | `HttpMcpTransport` |
| [`HttpMcpTransportOptions`](../declarations/mcp/transports.md#symbol-httpmcptransportoptions) | type | type | `HttpMcpTransportOptions` |
| [`InMemoryMcpTransport`](../declarations/mcp/transports.md#symbol-inmemorymcptransport) | runtime, type | class | `InMemoryMcpTransport` |
| [`JsonRpcErrorPayload`](../declarations/mcp/mcp-messages.md#symbol-jsonrpcerrorpayload) | type | type | `JsonRpcErrorPayload` |
| [`JsonRpcId`](../declarations/mcp/mcp-messages.md#symbol-jsonrpcid) | type | type | `JsonRpcId` |
| [`JsonRpcNotification`](../declarations/mcp/mcp-messages.md#symbol-jsonrpcnotification) | type | type | `JsonRpcNotification` |
| [`JsonRpcRequest`](../declarations/mcp/mcp-messages.md#symbol-jsonrpcrequest) | type | type | `JsonRpcRequest` |
| [`JsonRpcResponse`](../declarations/mcp/mcp-messages.md#symbol-jsonrpcresponse) | type | type | `JsonRpcResponse` |
| [`MCP_PROTOCOL_VERSION`](../declarations/mcp/mcp-messages.md#symbol-mcp_protocol_version) | runtime | value | `MCP_PROTOCOL_VERSION` |
| [`MCP_STATELESS_VERSION`](../declarations/mcp/mcp-messages.md#symbol-mcp_stateless_version) | runtime | value | `MCP_STATELESS_VERSION` |
| [`McpAuthorization`](../declarations/mcp/authorization.md#symbol-mcpauthorization) | type | interface | `McpAuthorization` |
| [`McpAuthorizationChallenge`](../declarations/mcp/authorization.md#symbol-mcpauthorizationchallenge) | type | interface | `McpAuthorizationChallenge` |
| [`McpCatalog`](../declarations/mcp/list-changes.md#symbol-mcpcatalog) | type | type | `McpCatalog` |
| [`McpClient`](../declarations/mcp/client.md#symbol-mcpclient) | runtime, type | class | `McpClient` |
| [`McpClientOptions`](../declarations/mcp/client.md#symbol-mcpclientoptions) | type | type | `McpClientOptions` |
| [`McpContentItem`](../declarations/mcp/mcp-messages.md#symbol-mcpcontentitem) | type | type | `McpContentItem` |
| [`McpDiscoveryOptions`](../declarations/mcp/authorization.md#symbol-mcpdiscoveryoptions) | type | interface | `McpDiscoveryOptions` |
| [`McpError`](../declarations/mcp/mcp-messages.md#symbol-mcperror) | runtime, type | class | `McpError` |
| [`McpGetPromptResult`](../declarations/mcp/mcp-messages.md#symbol-mcpgetpromptresult) | type | type | `McpGetPromptResult` |
| [`McpInitializeResult`](../declarations/mcp/mcp-messages.md#symbol-mcpinitializeresult) | type | type | `McpInitializeResult` |
| [`McpInputHandler`](../declarations/mcp/interactions.md#symbol-mcpinputhandler) | type | type | `McpInputHandler` |
| [`McpInputHandlers`](../declarations/mcp/interactions.md#symbol-mcpinputhandlers) | type | type | `McpInputHandlers` |
| [`McpInteractionOptions`](../declarations/mcp/interactions.md#symbol-mcpinteractionoptions) | type | type | `McpInteractionOptions` |
| [`McpManagedServerStatus`](../declarations/mcp/server-manager.md#symbol-mcpmanagedserverstatus) | type | type | `McpManagedServerStatus` |
| [`McpManager`](../declarations/mcp/server-manager.md#symbol-mcpmanager) | runtime, type | class | `McpManager` |
| [`McpManagerOptions`](../declarations/mcp/server-manager.md#symbol-mcpmanageroptions) | type | type | `McpManagerOptions` |
| [`McpOutputFile`](../declarations/mcp/tool-output.md#symbol-mcpoutputfile) | type | type | `McpOutputFile` |
| [`McpOutputOptions`](../declarations/mcp/tool-output.md#symbol-mcpoutputoptions) | type | interface | `McpOutputOptions` |
| [`McpPage`](../declarations/mcp/mcp-messages.md#symbol-mcppage) | type | type | `McpPage` |
| [`McpPageOptions`](../declarations/mcp/mcp-messages.md#symbol-mcppageoptions) | type | type | `McpPageOptions` |
| [`McpProgress`](../declarations/mcp/progress.md#symbol-mcpprogress) | type | type | `McpProgress` |
| [`McpPrompt`](../declarations/mcp/mcp-messages.md#symbol-mcpprompt) | type | type | `McpPrompt` |
| [`McpPromptArgument`](../declarations/mcp/mcp-messages.md#symbol-mcppromptargument) | type | type | `McpPromptArgument` |
| [`McpPromptMessage`](../declarations/mcp/mcp-messages.md#symbol-mcppromptmessage) | type | type | `McpPromptMessage` |
| [`McpRequestOptions`](../declarations/mcp/progress.md#symbol-mcprequestoptions) | type | type | `McpRequestOptions` |
| [`McpResource`](../declarations/mcp/mcp-messages.md#symbol-mcpresource) | type | type | `McpResource` |
| [`McpResourceContent`](../declarations/mcp/mcp-messages.md#symbol-mcpresourcecontent) | type | type | `McpResourceContent` |
| [`McpResourceTemplate`](../declarations/mcp/mcp-messages.md#symbol-mcpresourcetemplate) | type | type | `McpResourceTemplate` |
| [`McpServerCapabilities`](../declarations/mcp/mcp-messages.md#symbol-mcpservercapabilities) | type | type | `McpServerCapabilities` |
| [`McpServerEntryOptions`](../declarations/mcp/server-manager.md#symbol-mcpserverentryoptions) | type | type | `McpServerEntryOptions` |
| [`McpServerInfo`](../declarations/mcp/mcp-messages.md#symbol-mcpserverinfo) | type | type | `McpServerInfo` |
| [`McpToolAnnotations`](../declarations/mcp/mcp-messages.md#symbol-mcptoolannotations) | type | type | `McpToolAnnotations` |
| [`McpToolCallResult`](../declarations/mcp/mcp-messages.md#symbol-mcptoolcallresult) | type | type | `McpToolCallResult` |
| [`McpToolDefinition`](../declarations/mcp/mcp-messages.md#symbol-mcptooldefinition) | type | type | `McpToolDefinition` |
| [`McpTransport`](../declarations/mcp/mcp-messages.md#symbol-mcptransport) | type | interface | `McpTransport` |
| [`McpTransportMessage`](../declarations/mcp/mcp-messages.md#symbol-mcptransportmessage) | type | type | `McpTransportMessage` |
| [`StreamMcpTransport`](../declarations/mcp/stream.md#symbol-streammcptransport) | runtime, type | class | `StreamMcpTransport` |
| [`StreamMcpTransportOptions`](../declarations/mcp/stream.md#symbol-streammcptransportoptions) | type | type | `StreamMcpTransportOptions` |
| [`createInMemoryMcpPair`](../declarations/mcp/transports.md#symbol-createinmemorymcppair) | runtime | function | `createInMemoryMcpPair` |
| [`createMcpExtension`](../declarations/mcp/mcp-extension.md#symbol-createmcpextension) | runtime | function | `createMcpExtension` |
| [`createMcpOutput`](../declarations/mcp/tool-output.md#symbol-createmcpoutput) | runtime | function | `createMcpOutput` |
| [`discoverMcpAuthorization`](../declarations/mcp/authorization.md#symbol-discovermcpauthorization) | runtime | function | `discoverMcpAuthorization` |
| [`isTransportMessage`](../declarations/mcp/mcp-messages.md#symbol-istransportmessage) | runtime | function | `isTransportMessage` |
| [`mcpAuthorizationChallenge`](../declarations/mcp/authorization.md#symbol-mcpauthorizationchallenge-1) | runtime | function | `mcpAuthorizationChallenge` |
| [`mcpProgressWriter`](../declarations/mcp/progress.md#symbol-mcpprogresswriter) | runtime | function | `mcpProgressWriter` |
| [`mcpToolBindings`](../declarations/mcp/tool-bindings.md#symbol-mcptoolbindings) | runtime | function | `mcpToolBindings` |
| [`mcpToolOutput`](../declarations/mcp/tool-output.md#symbol-mcptooloutput) | runtime | function | `mcpToolOutput` |
| [`parseMcpToolResult`](../declarations/mcp/result-validation.md#symbol-readtoolresult) | runtime | function | `readToolResult` |
