import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpToolContext } from "./tool-utils";

const promptArgsSchema = {
  layoutUid: z.string().optional(),
  sessionKey: z.string().optional(),
};

const textPrompt = (text: string): { messages: { role: "user"; content: { type: "text"; text: string } }[] } => ({
  messages: [{ role: "user", content: { type: "text", text } }],
});

/** Registers the three agent prompts (design §6.4). */
export const registerPrompts = (server: McpServer, _ctx: McpToolContext): void => {
  server.registerPrompt(
    "layout-overflow-cleanup",
    {
      title: "오버셋 정리",
      description: "텍스트 프레임의 넘침(오버셋)을 읽고 재구성하여 해소하는 절차.",
      argsSchema: promptArgsSchema,
    },
    () =>
      textPrompt(
        [
          "1. layout.text.get 으로 대상 텍스트 프레임의 전체 콘텐츠 모델(텍스트 + 런 스타일)을 읽는다.",
          "2. layout.frame.get 으로 프레임의 기하(geometry)와 role/visible/lock 을 확인한다.",
          "3. 스타일(행간·자간·글자 크기)·프레임 크기·스레딩으로 오버셋을 해소한다. 빈 영역·흘림 대상은 layout.space.scan 으로 확인한다. 사용자 명시 요청 없이는 기사 문자열을 축약·수정하지 않는다.",
          "4. 스타일만 바꿀 때도 원문 문자열을 그대로 둔 채 전체 콘텐츠 모델을 재구성해 layout.text.replace 에 baseRevision·idempotencyKey 와 함께 보낸다(문자열 수정은 사용자 명시 요청 시에만).",
          "5. layout.text.get 으로 다시 읽어 오버셋이 해소됐는지 검증한다.",
          "6. 실패하거나 STALE_REVISION 이 반환되면 다시 읽고 재시도하고, 최종 실패 시 layout.undo 로 되돌린 뒤 원문 축약 대신 사람에게 보고한다.",
        ].join("\n"),
      ),
  );

  server.registerPrompt(
    "layout-fit-article-text",
    {
      title: "기사 텍스트 맞춤",
      description: "기사 텍스트를 페이지 레이아웃에 맞추는 절차.",
      argsSchema: promptArgsSchema,
    },
    () =>
      textPrompt(
        [
          "1. layout.page.get 으로 페이지의 기하와 컬럼/여백을 읽는다.",
          "2. layout.text.get 으로 기사 텍스트 프레임의 콘텐츠를 읽는다.",
          "3. 레이아웃에 맞게 스타일·프레임 크기를 조정한다. 빈 영역·배치 가능 공간은 layout.space.scan 으로 파악한다. 사용자 명시 요청 없이는 기사 문자열을 수정하지 않는다.",
          "4. layout.frame.resize 또는 layout.frame.setProps 로 프레임을 조정하고, 스타일은 원문 문자열을 보존한 전체 콘텐츠 모델로 layout.text.replace 에 주입한다(문자열 수정은 명시 요청 시에만).",
          "5. 여러 변경은 layout.batch.apply 로 하나의 원자적 배치로 묶는다.",
          "6. layout.text.get 으로 결과를 검증하고, 실패 시 layout.undo 로 되돌린다.",
        ].join("\n"),
      ),
  );

  server.registerPrompt(
    "layout-frame-alignment-check",
    {
      title: "프레임 정렬 점검",
      description: "프레임 정렬·간격·여백을 점검하고 어긋남을 교정하는 절차.",
      argsSchema: promptArgsSchema,
    },
    () =>
      textPrompt(
        [
          "1. layout.page.get 으로 페이지의 프레임 목록을 읽는다.",
          "2. layout.frame.get 으로 각 프레임의 기하를 읽는다.",
          "3. 정렬·간격·여백 기준 대비 어긋남을 계산한다.",
          "4. layout.frame.move / layout.frame.resize 로 각 프레임을 수정하고 layout.batch.apply 로 원자적으로 적용한다.",
          "5. layout.page.get 으로 재검증하고, 실패 시 layout.undo 로 되돌린다.",
        ].join("\n"),
      ),
  );
};
