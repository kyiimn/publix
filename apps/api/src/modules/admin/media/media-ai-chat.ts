import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import type { AiChatMessage, AiChatOptions, AiChatResponse } from "@paper-gen/dto";

const logger = createLogger("MediaAiChatClient");

type ResolvedAiConfig = {
  type: "OPENAI" | "CLAUDE" | "GEMINI" | "CUSTOM";
  apiKey: string;
  apiUrl: string | null;
  apiModel: string;
};

/**
 * Resolve the MediaAIInfo for a media by mediaUid.
 * @param mediaUid - Target media UID
 * @returns The active AI configuration
 * @throws HttpError 404 if media not found, 400 if AI not configured or disabled
 */
const resolveConfig = async (mediaUid: string): Promise<ResolvedAiConfig> => {
  const media = await prisma.mediaInfo.findUnique({
    where: { uid: mediaUid },
    select: { uid: true },
  });
  if (!media) {
    throw new HttpError(404, "Media not found", "NOT_FOUND");
  }

  const ai = await prisma.mediaAIInfo.findUnique({
    where: { mediaUid },
    select: { type: true, apiKey: true, apiUrl: true, apiModel: true, isUse: true },
  });

  if (!ai || !ai.isUse || ai.type === "NONE") {
    throw new HttpError(400, "AI가 설정되어 있지 않거나 비활성화되어 있습니다.", "AI_NOT_CONFIGURED");
  }

  if (!ai.apiKey || !ai.apiModel) {
    throw new HttpError(400, "AI API Key 또는 Model이 설정되지 않았습니다.", "AI_CONFIG_INCOMPLETE");
  }

  return {
    type: ai.type as ResolvedAiConfig["type"],
    apiKey: ai.apiKey,
    apiUrl: ai.apiUrl,
    apiModel: ai.apiModel,
  };
};

type OpenAiMessage = { role: "system" | "user" | "assistant"; content: string };

const toOpenAiMessages = (systemPrompt: string | null, messages: AiChatMessage[]): OpenAiMessage[] => {
  const result: OpenAiMessage[] = [];
  if (systemPrompt) {
    result.push({ role: "system", content: systemPrompt });
  }
  for (const msg of messages) {
    result.push({ role: msg.role, content: msg.content });
  }
  return result;
};

/**
 * OpenAI reasoning 모델(o-series)은 temperature 파라미터를 지원하지 않는다.
 * 모델명으로 o-series 여부를 판별한다.
 *
 * 대상: `o1`, `o1-mini`, `o1-preview`, `o3`, `o3-mini`, `o4-mini` 및 날짜 스냅샷(`o3-2025-04-16` 등).
 *
 * @param model - OpenAI 모델명
 * @returns temperature 미지원 모델이면 true
 *
 * @example
 * isOpenAiReasoningModel("o4-mini") // true
 * isOpenAiReasoningModel("o3-2025-04-16") // true
 * isOpenAiReasoningModel("gpt-4o") // false
 */
const isOpenAiReasoningModel = (model: string): boolean =>
  /^o\d+/i.test(model) || /^o1-(mini|preview)/i.test(model);

/**
 * 모델이 지원하지 않는 파라미터를 options에서 제거한다.
 *
 * OpenAI reasoning 모델은 temperature를 지원하지 않으므로 제거한다.
 *
 * @param options - 원본 AiChatOptions
 * @param model - 모델명
 * @returns 필터링된 options (원본이 변경되지 않음)
 */
const filterOptionsForModel = (
  options: AiChatOptions | undefined,
  model: string,
): AiChatOptions | undefined => {
  if (!options) return undefined;
  if (!isOpenAiReasoningModel(model)) return options;
  const rest: AiChatOptions = {};
  if (options.maxTokens !== undefined) rest.maxTokens = options.maxTokens;
  return Object.keys(rest).length === 0 ? undefined : rest;
};

/**
 * 에러가 temperature 미지원으로 인한 400인지 판별한다.
 * 사전 필터링을 우회하는 알려지지 않은 모델을 위한 안전망.
 *
 * @param err - catch 블록의 에러
 * @returns temperature 미지원 에러면 true
 */
const isUnsupportedTemperatureError = (err: unknown): boolean => {
  if (!(err instanceof Error)) return false;
  const message = err.message;
  return /temperature/i.test(message) && /unsupported|does not support|only the default/i.test(message);
};

const chatWithOpenAi = async (config: ResolvedAiConfig, systemPrompt: string | null, messages: AiChatMessage[], options?: AiChatOptions): Promise<AiChatResponse> => {
  const client = new OpenAI({ apiKey: config.apiKey });
  const filteredOptions = filterOptionsForModel(options, config.apiModel);
  try {
    const completion = await client.chat.completions.create({
      model: config.apiModel,
      messages: toOpenAiMessages(systemPrompt, messages),
      ...(filteredOptions?.temperature !== undefined && { temperature: filteredOptions.temperature }),
      ...(filteredOptions?.maxTokens !== undefined && { max_tokens: filteredOptions.maxTokens }),
    });
    const content = completion.choices[0]?.message?.content ?? "";
    return {
      content,
      model: completion.model ?? config.apiModel,
      usage: {
        inputTokens: completion.usage?.prompt_tokens,
        outputTokens: completion.usage?.completion_tokens,
      },
    };
  } catch (error) {
    if (filteredOptions?.temperature !== undefined && isUnsupportedTemperatureError(error)) {
      logger.warn("OpenAI temperature unsupported (unknown model), retrying without temperature", { model: config.apiModel });
      return chatWithOpenAi(config, systemPrompt, messages, { ...options, temperature: undefined });
    }
    logger.error("OpenAI chat error", { error });
    throw new HttpError(502, "OpenAI 호출에 실패했습니다.", "AI_CHAT_FAILED");
  }
};

const chatWithCustom = async (config: ResolvedAiConfig, systemPrompt: string | null, messages: AiChatMessage[], options?: AiChatOptions): Promise<AiChatResponse> => {
  const baseUrl = (config.apiUrl ?? "").replace(/\/+$/, "");
  const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const filteredOptions = filterOptionsForModel(options, config.apiModel);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.apiModel,
        messages: toOpenAiMessages(systemPrompt, messages),
        ...(filteredOptions?.temperature !== undefined && { temperature: filteredOptions.temperature }),
        ...(filteredOptions?.maxTokens !== undefined && { max_tokens: filteredOptions.maxTokens }),
      }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      if (response.status === 400 && filteredOptions?.temperature !== undefined && isUnsupportedTemperatureError(new Error(text))) {
        logger.warn("Custom AI temperature unsupported (unknown model), retrying without temperature", { model: config.apiModel, url });
        return chatWithCustom(config, systemPrompt, messages, { ...options, temperature: undefined });
      }
      logger.warn("Custom AI chat failed", { url, status: response.status });
      throw new HttpError(502, `AI 호출에 실패했습니다. (HTTP ${String(response.status)})`, "AI_CHAT_FAILED");
    }
    const body = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
      model?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = body.choices?.[0]?.message?.content ?? "";
    return {
      content,
      model: body.model ?? config.apiModel,
      usage: {
        inputTokens: body.usage?.prompt_tokens,
        outputTokens: body.usage?.completion_tokens,
      },
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    logger.error("Custom AI chat error", { url, error });
    throw new HttpError(502, "AI 호출 중 오류가 발생했습니다.", "AI_CHAT_FAILED");
  }
};

const chatWithAnthropic = async (config: ResolvedAiConfig, systemPrompt: string | null, messages: AiChatMessage[], options?: AiChatOptions): Promise<AiChatResponse> => {
  const client = new Anthropic({ apiKey: config.apiKey });
  try {
    const anthropicMessages: Anthropic.MessageParam[] = messages.map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
    }));
    const response = await client.messages.create({
      model: config.apiModel,
      max_tokens: options?.maxTokens ?? 4096,
      ...(systemPrompt && { system: systemPrompt }),
      messages: anthropicMessages,
      ...(options?.temperature !== undefined && { temperature: options.temperature }),
    });
    const content = response.content
      .filter((block) => block.type === "text")
      .map((block) => {
        if (block.type === "text") return block.text;
        return "";
      })
      .join("");
    return {
      content,
      model: response.model ?? config.apiModel,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      },
    };
  } catch (error) {
    logger.error("Anthropic chat error", { error });
    throw new HttpError(502, "Claude 호출에 실패했습니다.", "AI_CHAT_FAILED");
  }
};

const chatWithGemini = async (config: ResolvedAiConfig, systemPrompt: string | null, messages: AiChatMessage[], options?: AiChatOptions): Promise<AiChatResponse> => {
  const ai = new GoogleGenAI({ apiKey: config.apiKey });
  try {
    const contents = messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
    const response = await ai.models.generateContent({
      model: config.apiModel,
      contents,
      config: {
        ...(systemPrompt && { systemInstruction: systemPrompt }),
        ...(options?.temperature !== undefined && { temperature: options.temperature }),
        ...(options?.maxTokens !== undefined && { maxOutputTokens: options.maxTokens }),
      },
    });
    const content = response.text ?? "";
    return {
      content,
      model: config.apiModel,
      usage: {
        inputTokens: response.usageMetadata?.promptTokenCount,
        outputTokens: response.usageMetadata?.candidatesTokenCount,
      },
    };
  } catch (error) {
    logger.error("Gemini chat error", { error });
    throw new HttpError(502, "Gemini 호출에 실패했습니다.", "AI_CHAT_FAILED");
  }
};

export class MediaAiChatClient {
  /**
   * Send a chat request using the media's configured AI provider.
   *
   * @example
   * const client = new MediaAiChatClient();
   * const res = await client.chat(mediaUid, "너는 교정자야", [
   *   { role: "user", content: "맞춤법을 검사해줘" },
   * ]);
   *
   * @example
   * // Few-shot with multiple roles
   * const res = await client.chat(mediaUid, "너는 번역기야", [
   *   { role: "user", content: "Hello" },
   *   { role: "assistant", content: "안녕하세요" },
   *   { role: "user", content: "Good morning" },
   * ]);
   *
   * @param mediaUid - Target media UID
   * @param systemPrompt - Optional system prompt (role instruction)
   * @param messages - Conversation messages (user/assistant alternating)
   * @param options - Optional generation parameters (temperature, maxTokens)
   * @returns AiChatResponse with content, model, and token usage
   * @throws HttpError 404 if media not found
   * @throws HttpError 400 if AI not configured or disabled
   * @throws HttpError 502 on provider call failure
   */
  chat = async (
    mediaUid: string,
    systemPrompt: string | null,
    messages: AiChatMessage[],
    options?: AiChatOptions,
  ): Promise<AiChatResponse> => {
    const config = await resolveConfig(mediaUid);

    if (config.type === "OPENAI") {
      return chatWithOpenAi(config, systemPrompt, messages, options);
    }
    if (config.type === "CLAUDE") {
      return chatWithAnthropic(config, systemPrompt, messages, options);
    }
    if (config.type === "GEMINI") {
      return chatWithGemini(config, systemPrompt, messages, options);
    }
    return chatWithCustom(config, systemPrompt, messages, options);
  };
}