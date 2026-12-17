import type { z } from "zod";
import {
  isWriteEditorToolSpec,
  type EditorToolSpec,
} from "./tool-catalog.js";
import {
  RemoteReadEnvelopeSchema,
  RemoteWriteEnvelopeSchema,
} from "./mcp-tool.schema.js";

/**
 * Paired catalog entry + composed remote MCP input schema.
 *
 * Product catalogs (e.g. `CTS_REMOTE_EDITOR_CATALOG`) are composed from
 * product-neutral `EDITOR_TOOL_SPECS` through {@link toRemoteMcpInputSchema}.
 */
export type RemoteEditorCatalogEntry = {
  spec: EditorToolSpec;
  inputSchema: z.ZodType;
};

/**
 * Composes a product-neutral `EditorToolSpec` with remote MCP envelopes
 * (`layoutUid`, `sessionKey`, and write preconditions when applicable).
 *
 * @param spec - Product-neutral editor tool spec.
 * @returns The Zod input schema including the remote envelope.
 *
 * @example
 * ```ts
 * const entry = { spec, inputSchema: toRemoteMcpInputSchema(spec) };
 * ```
 */
export const toRemoteMcpInputSchema = (spec: EditorToolSpec): z.ZodType => {
  const envelope = isWriteEditorToolSpec(spec)
    ? RemoteWriteEnvelopeSchema
    : RemoteReadEnvelopeSchema;
  const extended = envelope.extend(spec.paramsSchema.shape);
  if (spec.validation?.kind === "exactlyOne") {
    const [first, second] = spec.validation.fields;
    const message = spec.validation.message;
    return extended.refine(
      (value) => (value[first] === undefined) !== (value[second] === undefined),
      { message },
    );
  }
  return extended;
};
