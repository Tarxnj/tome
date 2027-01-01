# `@tome/kit/terminal`

[Package reference](README.md)

Source: [`packages/kit/src/client/terminal.ts`](../../../packages/kit/src/client/terminal.ts).

52 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`PublishedTerminal`](../declarations/kit/client/terminal-catalog.md#symbol-publishedterminal) | type | interface | `PublishedTerminal` |
| [`RemoteTerminal`](../declarations/kit/client/terminal-catalog.md#symbol-remoteterminal) | type | interface | `RemoteTerminal` |
| [`TerminalAction`](../declarations/kit/client/terminal-extension.md#symbol-terminalaction) | type | interface | `TerminalAction` |
| [`TerminalAlignment`](../declarations/kit/client/terminal-layout.md#symbol-terminalalignment) | type | type | `TerminalAlignment` |
| [`TerminalApplication`](../declarations/kit/client/terminal-runner.md#symbol-terminalapplication) | type | interface | `TerminalApplication` |
| [`TerminalBlock`](../declarations/kit/client/terminal-layout.md#symbol-terminalblock) | type | type | `TerminalBlock` |
| [`TerminalCapabilities`](../declarations/kit/client/terminal-content.md#symbol-terminalcapabilities) | type | interface | `TerminalCapabilities` |
| [`TerminalChoice`](../declarations/kit/client/terminal-picker.md#symbol-terminalchoice) | type | interface | `TerminalChoice` |
| [`TerminalColumn`](../declarations/kit/client/terminal-layout.md#symbol-terminalcolumn) | type | type | `TerminalColumn` |
| [`TerminalContent`](../declarations/kit/client/terminal-content.md#symbol-terminalcontent) | type | type | `TerminalContent` |
| [`TerminalDiscovery`](../declarations/kit/client/terminal-catalog.md#symbol-terminaldiscovery) | type | interface | `TerminalDiscovery` |
| [`TerminalDraft`](../declarations/kit/client/terminal-bindings.md#symbol-terminaldraft) | runtime, type | class | `TerminalDraft` |
| [`TerminalDraftSnapshot`](../declarations/kit/client/terminal-bindings.md#symbol-terminaldraftsnapshot) | type | type | `TerminalDraftSnapshot` |
| [`TerminalEditPending`](../declarations/kit/client/terminal-bindings.md#symbol-terminaleditpending) | runtime, type | class | `TerminalEditPending` |
| [`TerminalEditor`](../declarations/kit/client/terminal-editor.md#symbol-terminaleditor) | runtime, type | class | `TerminalEditor` |
| [`TerminalExtension`](../declarations/kit/client/terminal-extension.md#symbol-terminalextension) | type | interface | `TerminalExtension` |
| [`TerminalGrants`](../declarations/kit/client/terminal-catalog.md#symbol-terminalgrants) | type | interface | `TerminalGrants` |
| [`TerminalImage`](../declarations/kit/client/terminal-content.md#symbol-terminalimage) | type | interface | `TerminalImage` |
| [`TerminalKey`](../declarations/kit/client/terminal-keyboard.md#symbol-terminalkey) | type | interface | `TerminalKey` |
| [`TerminalMarkdown`](../declarations/kit/client/terminal-markdown.md#symbol-terminalmarkdown) | type | interface | `TerminalMarkdown` |
| [`TerminalMouseEvent`](../declarations/kit/client/terminal-mouse.md#symbol-terminalmouseevent) | type | type | `TerminalMouseEvent` |
| [`TerminalOptions`](../declarations/kit/client/terminal-runner.md#symbol-terminaloptions) | type | interface | `TerminalOptions` |
| [`TerminalOverlay`](../declarations/kit/client/terminal-runner.md#symbol-terminaloverlay) | type | interface | `TerminalOverlay` |
| [`TerminalPicker`](../declarations/kit/client/terminal-picker.md#symbol-terminalpicker) | type | interface | `TerminalPicker` |
| [`TerminalRead`](../declarations/kit/client/terminal-bindings.md#symbol-terminalread) | type | type | `TerminalRead` |
| [`TerminalScope`](../declarations/kit/client/terminal-bindings.md#symbol-terminalscope) | runtime, type | class | `TerminalScope` |
| [`TerminalScreen`](../declarations/kit/client/terminal-runner.md#symbol-terminalscreen) | type | interface | `TerminalScreen` |
| [`TerminalSize`](../declarations/kit/client/terminal-runner.md#symbol-terminalsize) | type | interface | `TerminalSize` |
| [`TerminalSource`](../declarations/kit/client/terminal-bindings.md#symbol-terminalsource) | type | type | `TerminalSource` |
| [`TerminalTheme`](../declarations/kit/client/terminal-runner.md#symbol-terminaltheme) | type | type | `TerminalTheme` |
| [`bindTerminal`](../declarations/kit/client/terminal-runner.md#symbol-bindterminal) | runtime | function | `bindTerminal` |
| [`clipTerminal`](../declarations/kit/client/terminal-text.md#symbol-clipterminal) | runtime | function | `clipTerminal` |
| [`discoverTerminals`](../declarations/kit/client/terminal-catalog.md#symbol-discoverterminals) | runtime | function | `discoverTerminals` |
| [`launchTerminal`](../declarations/kit/client/terminal-runner.md#symbol-launchterminal) | runtime | function | `launchTerminal` |
| [`launchTerminalExtension`](../declarations/kit/client/terminal-extension.md#symbol-launchterminalextension) | runtime | function | `launchTerminalExtension` |
| [`parseTerminalKey`](../declarations/kit/client/terminal-keyboard.md#symbol-parseterminalkey) | runtime | function | `parseTerminalKey` |
| [`parseTerminalMouse`](../declarations/kit/client/terminal-mouse.md#symbol-parseterminalmouse) | runtime | function | `parseTerminalMouse` |
| [`renderTerminal`](../declarations/kit/client/terminal-runner.md#symbol-renderterminal) | runtime | function | `renderTerminal` |
| [`renderTerminalContent`](../declarations/kit/client/terminal-content.md#symbol-renderterminalcontent) | runtime | function | `renderTerminalContent` |
| [`terminalBox`](../declarations/kit/client/terminal-layout.md#symbol-terminalbox) | runtime | function | `terminalBox` |
| [`terminalCatalog`](../declarations/kit/client/terminal-catalog.md#symbol-terminalcatalog) | runtime | function | `terminalCatalog` |
| [`terminalColumns`](../declarations/kit/client/terminal-layout.md#symbol-terminalcolumns) | runtime | function | `terminalColumns` |
| [`terminalConfirm`](../declarations/kit/client/terminal-picker.md#symbol-terminalconfirm) | runtime | function | `terminalConfirm` |
| [`terminalImage`](../declarations/kit/client/terminal-content.md#symbol-terminalimage-1) | runtime | function | `terminalImage` |
| [`terminalMarkdown`](../declarations/kit/client/terminal-markdown.md#symbol-terminalmarkdown-1) | runtime | function | `terminalMarkdown` |
| [`terminalProgress`](../declarations/kit/client/terminal-layout.md#symbol-terminalprogress) | runtime | function | `terminalProgress` |
| [`terminalStack`](../declarations/kit/client/terminal-layout.md#symbol-terminalstack) | runtime | function | `terminalStack` |
| [`terminalTable`](../declarations/kit/client/terminal-layout.md#symbol-terminaltable) | runtime | function | `terminalTable` |
| [`terminalTabs`](../declarations/kit/client/terminal-layout.md#symbol-terminaltabs) | runtime | function | `terminalTabs` |
| [`terminalText`](../declarations/kit/client/terminal-layout.md#symbol-terminaltext) | runtime | function | `terminalText` |
| [`terminalWidth`](../declarations/kit/client/terminal-text.md#symbol-terminalwidth) | runtime | function | `terminalWidth` |
| [`wrapTerminal`](../declarations/kit/client/terminal-text.md#symbol-wrapterminal) | runtime | function | `wrapTerminal` |
