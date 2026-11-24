import * as React from "react";
import type { LayoutEditorFeatures } from "../components/features/features";
import type { LayoutAgentExecutor } from "../lib/layout-agent-executor";
import { mountWebMcpTools } from "../lib/web-mcp-bridge";
import type { WebMcpToolDefinition } from "../lib/web-mcp-types";

export type UseWebMcpOptions = {
  enabled: boolean;
  executor: LayoutAgentExecutor;
  features: Required<LayoutEditorFeatures>;
  isViewer: boolean;
  onAfterMutation?: () => void;
  extraTools?:
    | readonly WebMcpToolDefinition[]
    | ((executor: LayoutAgentExecutor) => readonly WebMcpToolDefinition[]);
};

/**
 * Registers catalog-derived WebMCP tools onto `navigator.modelContext` while the
 * editor is mounted and unregisters them cleanly on unmount or feature change.
 */
export const useWebMcp = ({
  enabled,
  executor,
  features,
  isViewer,
  onAfterMutation,
  extraTools,
}: UseWebMcpOptions): void => {
  const afterMutationRef = React.useRef(onAfterMutation);
  afterMutationRef.current = onAfterMutation;

  const resolvedExtraTools = React.useMemo(() => {
    if (extraTools === undefined) return undefined;
    return typeof extraTools === "function" ? extraTools(executor) : extraTools;
  }, [extraTools, executor]);

  React.useEffect(() => {
    if (!enabled) return undefined;
    return mountWebMcpTools({
      executor,
      features,
      isViewer,
      onAfterMutation: () => afterMutationRef.current?.(),
      ...(resolvedExtraTools !== undefined && { extraTools: resolvedExtraTools }),
    });
  }, [
    enabled,
    executor,
    features.pages,
    features.crossPageSpan,
    features.bleed,
    isViewer,
    resolvedExtraTools,
  ]);
};

