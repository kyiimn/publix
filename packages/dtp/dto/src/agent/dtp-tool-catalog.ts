import {
  EDITOR_TOOL_SPECS,
  toRemoteMcpInputSchema,
  type RemoteEditorCatalogEntry,
} from "@publix/dto";

export const DTP_REMOTE_EDITOR_CATALOG: readonly RemoteEditorCatalogEntry[] =
  EDITOR_TOOL_SPECS.map((spec) => ({
    spec,
    inputSchema: toRemoteMcpInputSchema(spec),
  }));
