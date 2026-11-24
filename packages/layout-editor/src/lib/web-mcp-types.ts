/**
 * Minimal structural TypeScript contracts for the browser WebMCP API
 * (`navigator.modelContext`), kept free of `any` and global DOM augmentation
 * so `@publix/layout-editor` remains compatible with strict TypeScript builds.
 */

/** Tool behavioral hints aligned with the latest W3C / Chrome WebMCP `ToolAnnotations`. */
export type WebMcpToolAnnotations = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  consequentialHint?: boolean;
  idempotentHint?: boolean;
  untrustedContentHint?: boolean;
};

/** Agent interaction context passed as the second argument to `execute(input, agent)`. */
export type WebMcpModelContextClient = {
  requestUserInteraction?: (callback: () => Promise<unknown>) => Promise<unknown>;
};

/** Standard text content payload returned by WebMCP tool executions. */
export type WebMcpTextContent = {
  type: "text";
  text: string;
};

/** Tool execution result returned to the browser's WebMCP host. */
export type WebMcpToolResult = {
  content: WebMcpTextContent[];
  isError?: boolean;
};

/** Single tool registration descriptor accepted by `document.modelContext.registerTool()`. */
export type WebMcpToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: WebMcpToolAnnotations;
  execute: (
    input: Record<string, unknown>,
    client?: WebMcpModelContextClient,
  ) => Promise<WebMcpToolResult>;
};

/** Options passed to `registerTool` for AbortSignal-based lifecycle cleanup. */
export type WebMcpRegisterOptions = {
  signal?: AbortSignal;
};

/** Minimal browser `document.modelContext` / `navigator.modelContext` surface. */
export type NavigatorModelContext = {
  registerTool?: (tool: WebMcpToolDefinition, options?: WebMcpRegisterOptions) => unknown;
  unregisterTool?: (name: string) => unknown;
  provideContext?: (context: { tools: WebMcpToolDefinition[] }) => unknown;
  clearContext?: () => unknown;
};

const isModelContextLike = (candidate: unknown): candidate is NavigatorModelContext => {
  if (typeof candidate !== "object" || candidate === null) return false;
  const record = candidate as Record<string, unknown>;
  return typeof record.registerTool === "function" || typeof record.provideContext === "function";
};

/**
 * Safely feature-detects WebMCP `modelContext` in the current browser runtime,
 * checking both `document.modelContext` (current spec) and
 * `navigator.modelContext` (legacy alias).
 *
 * @returns The model context object if supported, otherwise `null`.
 */
export const resolveNavigatorModelContext = (): NavigatorModelContext | null => {
  if (typeof document !== "undefined") {
    const docCandidate = (document as Document & { modelContext?: unknown }).modelContext;
    if (isModelContextLike(docCandidate)) return docCandidate;
  }
  if (typeof navigator !== "undefined") {
    const navCandidate = (navigator as Navigator & { modelContext?: unknown }).modelContext;
    if (isModelContextLike(navCandidate)) return navCandidate;
  }
  return null;
};

/** Serializes a successful tool payload into a standard WebMCP text content response. */
export const webMcpJsonResult = (data: unknown): WebMcpToolResult => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
});

/** Serializes a tool error payload into a standard WebMCP `isError: true` response. */
export const webMcpErrorResult = (
  code: string,
  message: string,
  extra?: { revision?: number; details?: unknown },
): WebMcpToolResult => ({
  isError: true,
  content: [
    {
      type: "text",
      text: JSON.stringify({
        ok: false,
        code,
        message,
        ...(extra?.revision !== undefined && { revision: extra.revision }),
        ...(extra?.details !== undefined && { details: extra.details }),
      }),
    },
  ],
});

