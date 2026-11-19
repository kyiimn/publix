import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  layoutFrameCreateSchema,
  layoutFrameCrossPageSchema,
  layoutFrameDeleteSchema,
  layoutFrameMoveSchema,
  layoutFrameReorderSchema,
  layoutFrameResizeSchema,
  layoutFrameSetPropsSchema,
  layoutImageSetPropsSchema,
} from "@publix/cts-dto";
import type { LayoutOp } from "@publix/dto";
import {
  errorContent,
  forwardOps,
  previewText,
  toolContent,
  type McpToolContext,
} from "../tool-utils";

/** Registers frame/image write tools that flow through `cmd.apply`. */
export const registerFrameWriteTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.image.setProps",
    {
      description:
        "Edit an image (by image or frame id): display rect, dpi, url, z-order, text-wrap mode/offset, object-fit.",
      inputSchema: layoutImageSetPropsSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "image.setProps",
          id: input.id,
          ...(input.x !== undefined && { x: input.x }),
          ...(input.y !== undefined && { y: input.y }),
          ...(input.width !== undefined && { width: input.width }),
          ...(input.height !== undefined && { height: input.height }),
          ...(input.dpi !== undefined && { dpi: input.dpi }),
          ...(input.url !== undefined && { url: input.url }),
          ...(input.zIndex !== undefined && { zIndex: input.zIndex }),
          ...(input.textWrapMode !== undefined && { textWrapMode: input.textWrapMode }),
          ...(input.textWrapOffset !== undefined && { textWrapOffset: input.textWrapOffset }),
          ...(input.objectFit !== undefined && { objectFit: input.objectFit }),
        };
        const result = await forwardOps(ctx, input, [op], "layout.image.setProps");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.move",
    {
      description: "Move a frame to an absolute position (mm). Requires baseRevision.",
      inputSchema: layoutFrameMoveSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "frame.move", id: input.id, left: input.left, top: input.top };
        const result = await forwardOps(ctx, input, [op], "layout.frame.move");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.resize",
    {
      description: "Resize a frame (mm). Requires baseRevision.",
      inputSchema: layoutFrameResizeSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "frame.resize", id: input.id, width: input.width, height: input.height };
        const result = await forwardOps(ctx, input, [op], "layout.frame.resize");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.setProps",
    {
      description:
        "Update frame role/visibility/lock/zIndex/rotation/background/borders/border color+style/padding, or convert position mode. Requires baseRevision.",
      inputSchema: layoutFrameSetPropsSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "frame.setProps",
          id: input.id,
          ...(input.role !== undefined && { role: input.role }),
          ...(input.visible !== undefined && { visible: input.visible }),
          ...(input.lock !== undefined && { lock: input.lock }),
          ...(input.zIndex !== undefined && { zIndex: input.zIndex }),
          ...(input.rotation !== undefined && { rotation: input.rotation }),
          ...(input.backgroundColor !== undefined && { backgroundColor: input.backgroundColor }),
          ...(input.backgroundOpacity !== undefined && { backgroundOpacity: input.backgroundOpacity }),
          ...(input.borderTopWidth !== undefined && { borderTopWidth: input.borderTopWidth }),
          ...(input.borderRightWidth !== undefined && { borderRightWidth: input.borderRightWidth }),
          ...(input.borderBottomWidth !== undefined && { borderBottomWidth: input.borderBottomWidth }),
          ...(input.borderLeftWidth !== undefined && { borderLeftWidth: input.borderLeftWidth }),
          ...(input.borderColor !== undefined && { borderColor: input.borderColor }),
          ...(input.borderStyle !== undefined && { borderStyle: input.borderStyle }),
          ...(input.paddingTop !== undefined && { paddingTop: input.paddingTop }),
          ...(input.paddingRight !== undefined && { paddingRight: input.paddingRight }),
          ...(input.paddingBottom !== undefined && { paddingBottom: input.paddingBottom }),
          ...(input.paddingLeft !== undefined && { paddingLeft: input.paddingLeft }),
          ...(input.convertPosition !== undefined && { convertPosition: input.convertPosition }),
        };
        const result = await forwardOps(ctx, input, [op], "layout.frame.setProps");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.reorder",
    {
      description: "Reposition frames relative to an anchor within a parent (id-based z reorder).",
      inputSchema: layoutFrameReorderSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "frame.reorder",
          frameIds: input.frameIds,
          parentId: input.parentId,
          anchor: input.anchor,
        };
        const result = await forwardOps(ctx, input, [op], "layout.frame.reorder");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.crossPage",
    {
      description: "Create/expand/collapse a cross-page span for a frame (document mode).",
      inputSchema: layoutFrameCrossPageSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "frame.crossPage",
          frameIds: input.frameIds,
          ...(input.crossPageCount !== undefined && { crossPageCount: input.crossPageCount }),
          ...(input.crossPageDestWidth !== undefined && { crossPageDestWidth: input.crossPageDestWidth }),
          ...(input.crossPageDestWidthMm !== undefined && { crossPageDestWidthMm: input.crossPageDestWidthMm }),
          ...(input.placement !== undefined && { placement: input.placement }),
        };
        const result = await forwardOps(ctx, input, [op], "layout.frame.crossPage");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.create",
    {
      description:
        "Create a frame under a page, frame, or table cell. Returns createdIds for follow-up ops.",
      inputSchema: layoutFrameCreateSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "frame.create",
          parentId: input.parentId,
          type: input.type,
          rect: input.rect,
          ...(input.position !== undefined && { position: input.position }),
          ...(input.role !== undefined && { role: input.role }),
          ...(input.zIndex !== undefined && { zIndex: input.zIndex }),
          ...(input.content !== undefined && { content: input.content }),
        };
        const result = await forwardOps(ctx, input, [op], "layout.frame.create", previewText(input.content));
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.delete",
    {
      description: "Delete a frame. Always requires human approval in the editor.",
      inputSchema: layoutFrameDeleteSchema,
      annotations: { destructiveHint: true },
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "frame.delete", id: input.id };
        const result = await forwardOps(ctx, input, [op], "layout.frame.delete");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
