import { ErrorCode, createLogger } from "@publix/core";
import {
  EDITOR_RESOURCE_TOOL_SPECS,
  EDITOR_TOOL_SPECS,
  LAYOUT_GUIDE_TOOL_SPEC,
  LayoutOpSchema,
  WebMcpWriteEnvelopeSchema,
  buildOpFromCatalogInput,
  isWriteEditorToolSpec,
  resolveCatalogTargetId,
  toWebMcpJsonSchema,
  validateCatalogToolInput,
  type EditorResourceToolSpec,
  type EditorToolSpec,
  type LayoutGuideSection,
} from "@publix/dto";
import type { LayoutEditorFeatures } from "../components/features/features";
import { EditorResourceRegistry } from "./editor-resources";
import type {
  AgentExecutionResult,
  LayoutAgentBinding,
  LayoutAgentExecutor,
} from "./layout-agent-executor";
import {
  resolveNavigatorModelContext,
  webMcpErrorResult,
  webMcpJsonResult,
  type NavigatorModelContext,
  type WebMcpToolDefinition,
  type WebMcpToolResult,
} from "./web-mcp-types";

const logger = createLogger("WebMcpBridge");

/** Default agent binding used when tools execute directly inside the browser tab. */
export const WEBMCP_AGENT_BINDING: LayoutAgentBinding = {
  agentKey: "webmcp",
  scope: { kind: "document" },
  agentName: "WebMCP Browser Agent",
};

/** Synthetic session key passed to `applyOps` for in-browser WebMCP calls. */
export const WEBMCP_SESSION_KEY = "webmcp-local";

const UNIT_INFO_DEFAULTS = {
  fontSize: "mm",
  lineGap: "%",
  letterSpacing: "%",
} as const;

const BUILTIN_WEBMCP_GUIDE: Record<LayoutGuideSection, string> = {
  overview: [
    "# Layout Editor WebMCP Guide",
    "",
    "1. Call `layout.document.summary` first to inspect page/frame ids, roles, and positions.",
    "2. Inspect valid fonts/colors/styles/units via `layout.fonts.list`, `layout.colors.list`, `layout.styles.list`, `layout.units.get` before setting styles.",
    "3. Read target details via `layout.frame.get` / `layout.text.get` / `layout.page.get` and measure free space via `layout.space.scan`.",
    "4. Always address elements by `id`. Check `position` (`static` = column index / width in columns / height in lines / top in mm; `absolute` = all mm).",
    "5. Never modify `header`, `ad`, or `lock: true` frames. Preserve original article text unless explicitly asked to edit copy.",
    "6. Supply `intent` on every write tool (`baseRevision` is optional; omit for current revision or pass for optimistic concurrency). Group multi-step edits with `layout.batch.apply`.",
  ].join("\n"),
  "data-model":
    "DocumentData = { pages: PageData[], stories?, width, height, columns, gap }. Every node has an id. Static frames use column/line units for left/width/height and mm for top; absolute frames use mm.",
  "editing-guide":
    "Use id-addressed ops only. Always include `intent`. Use `layout.batch.apply` to combine multi-op edits into a single undo entry. Destructive `layout.frame.delete` requires human approval in the editor.",
  "design-guide":
    "Inspect free space via `layout.space.scan` before inserting or resizing frames. Verify zero text overflow via `layout.text.get` / `layout.thread.get` after styling or placement.",
  "field-reference":
    "Use `layout.fonts.list` for fontFamily, `layout.colors.list` for CMYK color names, `layout.styles.list` for named presets, and `layout.units.get` for display unit conversions.",
};

/** Options for building and mounting WebMCP tools from the declarative catalog. */
export type WebMcpBridgeOptions = {
  executor: LayoutAgentExecutor;
  features: Required<LayoutEditorFeatures>;
  isViewer: boolean;
  onAfterMutation?: () => void;
  extraTools?: readonly WebMcpToolDefinition[];
  modelContext?: NavigatorModelContext | null;
};

/** Converts an `AgentExecutionResult` into a WebMCP tool response. */
export const executionResultToWebMcp = (
  result: AgentExecutionResult,
  wrapData?: "data" | "spread",
): WebMcpToolResult => {
  if (!result.ok) {
    return webMcpErrorResult(
      result.code ?? ErrorCode.INTERNAL_ERROR,
      result.message ?? result.code ?? "Tool execution failed",
      {
        ...(result.revision !== undefined && { revision: result.revision }),
        ...(result.details !== undefined && { details: result.details }),
      },
    );
  }
  if (wrapData === "data") {
    return webMcpJsonResult({ ok: true, data: result.data });
  }
  const payload =
    typeof result.data === "object" && result.data !== null && !Array.isArray(result.data)
      ? (result.data as Record<string, unknown>)
      : { data: result.data };
  return webMcpJsonResult({ ok: true, ...payload });
};

const executeCatalogSpec = async (
  spec: EditorToolSpec,
  rawInput: Record<string, unknown> | undefined,
  executor: LayoutAgentExecutor,
  onAfterMutation?: () => void,
): Promise<WebMcpToolResult> => {
  const schema = isWriteEditorToolSpec(spec)
    ? WebMcpWriteEnvelopeSchema.extend(spec.paramsSchema.shape)
    : spec.paramsSchema;
  const parsed = schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return webMcpErrorResult(
      ErrorCode.VALIDATION_ERROR,
      parsed.error.issues[0]?.message ?? "Invalid tool input",
    );
  }

  const input = parsed.data as Record<string, unknown>;
  const validation = validateCatalogToolInput(spec, input);
  if (!validation.ok) {
    return webMcpErrorResult(ErrorCode.OP_INVALID, validation.message);
  }

  if (spec.kind === "op") {
    let op: ReturnType<typeof buildOpFromCatalogInput>;
    try {
      op = buildOpFromCatalogInput(spec, input);
    } catch (err) {
      const zodIssues = (err as { issues?: Array<{ message?: string }> } | null)?.issues;
      const message = zodIssues?.[0]?.message ?? (err instanceof Error ? err.message : "Invalid tool input");
      return webMcpErrorResult(ErrorCode.VALIDATION_ERROR, message);
    }
    const baseRevision =
      typeof input.baseRevision === "number" ? input.baseRevision : undefined;
    const result = await executor.executeApply(WEBMCP_AGENT_BINDING, WEBMCP_SESSION_KEY, {
      ops: [op],
      intent: String(input.intent),
      ...(baseRevision !== undefined && { baseRevision }),
      strictRevision: false,
    });
    if (result.ok) onAfterMutation?.();
    return executionResultToWebMcp(result, "spread");
  }

  if (spec.kind === "batch") {
    const parsedOps = LayoutOpSchema.array().safeParse(input.ops);
    if (!parsedOps.success) {
      return webMcpErrorResult(ErrorCode.OP_INVALID, "Invalid ops batch");
    }
    const baseRevision =
      typeof input.baseRevision === "number" ? input.baseRevision : undefined;
    const result = await executor.executeApply(WEBMCP_AGENT_BINDING, WEBMCP_SESSION_KEY, {
      ops: parsedOps.data,
      intent: String(input.intent),
      ...(baseRevision !== undefined && { baseRevision }),
      strictRevision: false,
    });
    if (result.ok) onAfterMutation?.();
    return executionResultToWebMcp(result, "spread");
  }

  if (spec.kind === "undo") {
    const baseRevision =
      typeof input.baseRevision === "number" ? input.baseRevision : undefined;
    const historyId = typeof input.historyId === "string" ? input.historyId : undefined;
    const result = executor.executeUndo(WEBMCP_AGENT_BINDING, {
      ...(baseRevision !== undefined && { baseRevision }),
      ...(historyId !== undefined && { historyId }),
      strictRevision: false,
    });
    if (result.ok) onAfterMutation?.();
    return executionResultToWebMcp(result, "spread");
  }

  if (spec.kind === "summary") {
    return webMcpJsonResult({
      ok: true,
      summary: executor.getSummary(),
      guideHint:
        "Call layout.guide.get({ section: 'overview' }) before editing for coordinate system & design rules.",
    });
  }

  if (spec.kind === "thread.get") {
    const id = resolveCatalogTargetId([spec.idField ?? "frameId"], input);
    const result = executor.executeThreadGet(WEBMCP_AGENT_BINDING, id);
    return executionResultToWebMcp(result, "data");
  }

  if (spec.kind !== "doc.get") {
    return webMcpErrorResult(ErrorCode.INTERNAL_ERROR, `Unsupported tool kind: ${spec.kind}`);
  }

  const id = resolveCatalogTargetId(spec.idFields, input);
  if (id === undefined) {
    return webMcpErrorResult(ErrorCode.OP_INVALID, "Target id is required");
  }
  const result = executor.executeDocGet(WEBMCP_AGENT_BINDING, {
    scope: spec.scope,
    id,
    ...(validation.range !== undefined && validation.range),
  });
  return executionResultToWebMcp(result, "data");
};

const executeResourceSpec = async (
  spec: EditorResourceToolSpec,
  rawInput: Record<string, unknown> | undefined,
): Promise<WebMcpToolResult> => {
  const parsed = spec.paramsSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return webMcpErrorResult(
      ErrorCode.VALIDATION_ERROR,
      parsed.error.issues[0]?.message ?? "Invalid tool input",
    );
  }
  const input = parsed.data as Record<string, unknown>;

  if (spec.resource === "fonts") {
    const items = await EditorResourceRegistry.loadFonts();
    return webMcpJsonResult({ ok: true, items, total: items.length });
  }
  if (spec.resource === "colors") {
    const items = await EditorResourceRegistry.loadColors();
    return webMcpJsonResult({ ok: true, items, total: items.length });
  }
  if (spec.resource === "styles") {
    const styleTypeFilter =
      typeof input.styleType === "string" ? input.styleType.toLowerCase() : undefined;
    const all = await EditorResourceRegistry.loadStylePresets();
    const items =
      styleTypeFilter !== undefined
        ? all.filter((preset) => (preset.styleType ?? "paragraph") === styleTypeFilter)
        : all;
    return webMcpJsonResult({ ok: true, items, total: items.length });
  }
  const unitInfo = await EditorResourceRegistry.loadUnitConfig();
  if (unitInfo === undefined) {
    return webMcpJsonResult({
      ok: true,
      configured: false,
      unitInfo: null,
      defaults: UNIT_INFO_DEFAULTS,
    });
  }
  return webMcpJsonResult({ ok: true, configured: true, unitInfo });
};

/**
 * Builds the complete WebMCP tool list for an active `LayoutEditor` instance.
 *
 * Filters out write tools in viewer mode, enforces `LayoutEditorFeatures`
 * gates, maps `EDITOR_RESOURCE_TOOL_SPECS` to `EditorResourceRegistry`, and
 * appends any host-supplied `extraTools`.
 */
export const buildWebMcpTools = (options: WebMcpBridgeOptions): WebMcpToolDefinition[] => {
  const tools: WebMcpToolDefinition[] = [];

  // Register guide first so browser sidebar agents see the domain skill entry point immediately.
  tools.push({
    name: LAYOUT_GUIDE_TOOL_SPEC.name,
    description: LAYOUT_GUIDE_TOOL_SPEC.description,
    inputSchema: toWebMcpJsonSchema(LAYOUT_GUIDE_TOOL_SPEC),
    annotations: LAYOUT_GUIDE_TOOL_SPEC.annotations,
    execute: async (rawInput) => {
      const parsed = LAYOUT_GUIDE_TOOL_SPEC.paramsSchema.safeParse(rawInput ?? {});
      if (!parsed.success) {
        return webMcpErrorResult(
          ErrorCode.VALIDATION_ERROR,
          parsed.error.issues[0]?.message ?? "Invalid tool input",
        );
      }
      const section = (parsed.data as { section: LayoutGuideSection }).section;
      const hostGuide = await EditorResourceRegistry.loadAgentGuide(section);
      if (hostGuide !== null && hostGuide !== "") {
        return webMcpJsonResult({ ok: true, section, source: "host", content: hostGuide });
      }
      return webMcpJsonResult({
        ok: true,
        section,
        source: "builtin",
        content: BUILTIN_WEBMCP_GUIDE[section],
      });
    },
  });

  for (const spec of EDITOR_TOOL_SPECS) {
    if (options.isViewer && isWriteEditorToolSpec(spec)) continue;
    if (spec.featureGate !== undefined && !options.features[spec.featureGate]) continue;

    tools.push({
      name: spec.name,
      description: spec.description,
      inputSchema: toWebMcpJsonSchema(spec),
      ...(spec.annotations !== undefined && {
        annotations: {
          ...spec.annotations,
          ...(spec.annotations.destructiveHint === true && { consequentialHint: true }),
        },
      }),
      execute: async (input) =>
        executeCatalogSpec(spec, input, options.executor, options.onAfterMutation),
    });
  }

  for (const spec of EDITOR_RESOURCE_TOOL_SPECS) {
    tools.push({
      name: spec.name,
      description: spec.description,
      inputSchema: toWebMcpJsonSchema(spec),
      annotations: spec.annotations,
      execute: async (input) => executeResourceSpec(spec, input),
    });
  }

  for (const extra of options.extraTools ?? []) {
    if (options.isViewer && extra.annotations?.readOnlyHint !== true) continue;
    tools.push(extra);
  }

  return tools;
};

const isAbortError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "name" in error &&
  (error as { name?: unknown }).name === "AbortError";

const watchAsyncRejection = (maybePromise: unknown, label: string, meta?: unknown): void => {
  if (
    typeof maybePromise === "object" &&
    maybePromise !== null &&
    "catch" in maybePromise &&
    typeof (maybePromise as Promise<unknown>).catch === "function"
  ) {
    void (maybePromise as Promise<unknown>).catch((error: unknown) => {
      if (isAbortError(error)) return;
      logger.warn(label, meta !== undefined ? { meta, error } : error);
    });
  }
};

/**
 * Mounts WebMCP tools onto `document.modelContext` / `navigator.modelContext`
 * (or an injected context) and returns a cleanup function that aborts the
 * registration signal and unregisters every registered tool.
 */
export const mountWebMcpTools = (options: WebMcpBridgeOptions): (() => void) => {
  const context =
    options.modelContext !== undefined ? options.modelContext : resolveNavigatorModelContext();
  if (context === null) {
    return () => { };
  }

  const tools = buildWebMcpTools(options);
  if (tools.length === 0) {
    return () => { };
  }

  if (typeof context.registerTool === "function") {
    const controller = new AbortController();
    const registeredNames: string[] = [];
    for (const tool of tools) {
      try {
        watchAsyncRejection(
          context.registerTool(tool, { signal: controller.signal }),
          "Async WebMCP tool registration rejected",
          tool.name,
        );
        registeredNames.push(tool.name);
      } catch (error) {
        if (!isAbortError(error)) {
          logger.warn("Failed to register WebMCP tool", { tool: tool.name, error });
        }
      }
    }
    logger.debug("WebMCP tools registered via registerTool", { count: registeredNames.length });
    return () => {
      controller.abort();
      for (const name of registeredNames) {
        try {
          watchAsyncRejection(
            context.unregisterTool?.(name),
            "Async WebMCP tool unregistration rejected",
            name,
          );
        } catch (error) {
          logger.warn("Failed to unregister WebMCP tool", { tool: name, error });
        }
      }
    };
  }

  if (typeof context.provideContext === "function") {
    try {
      watchAsyncRejection(
        context.provideContext({ tools }),
        "Async WebMCP provideContext rejected",
      );
      logger.debug("WebMCP tools registered via provideContext", { count: tools.length });
    } catch (error) {
      logger.warn("Failed to provide WebMCP context", error);
    }
    return () => {
      try {
        watchAsyncRejection(context.clearContext?.(), "Async WebMCP clearContext rejected");
      } catch (error) {
        logger.warn("Failed to clear WebMCP context", error);
      }
    };
  }

  return () => { };
};
