import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import type { AiModelsQuery, AiModelsResponse } from "@paper-gen/dto";

const logger = createLogger("MediaAiModelsService");

const AI_MODELS_TIMEOUT_MS = 15_000;

const NON_TEXT_PREFIXES = /^(text-embedding|dall-e|tts-|whisper|babbage|davinci|omni-|realtime|audio-)/;
const TEXT_PREFIXES = /^(gpt-|^o[1-9]|^chatgpt)/;

const filterTextModels = (ids: string[]): string[] => {
  const textIds = ids.filter((id) => !NON_TEXT_PREFIXES.test(id) && TEXT_PREFIXES.test(id));
  return [...new Set(textIds)].sort();
};

const buildModelsUrl = (apiUrl: string): string => {
  const trimmed = apiUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/models") ? trimmed : `${trimmed}/models`;
};

const fetchCustomModels = async (apiUrl: string, apiKey: string): Promise<string[]> => {
  const url = buildModelsUrl(apiUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AI_MODELS_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      logger.warn("Custom AI models fetch failed", { url, status: response.status });
      throw new HttpError(502, `모델 목록을 불러올 수 없습니다. (HTTP ${String(response.status)})`, "AI_MODELS_FETCH_FAILED");
    }
    const body = await response.json() as { data?: Array<{ id?: unknown }>; models?: Array<string | { id?: unknown }> };
    const raw = body.data ?? body.models ?? [];
    const ids = (raw as unknown[])
      .map((entry): string | undefined => {
        if (typeof entry === "string") return entry;
        if (entry && typeof entry === "object" && "id" in entry && typeof (entry as { id: unknown }).id === "string") {
          return (entry as { id: string }).id;
        }
        return undefined;
      })
      .filter((id): id is string => id !== undefined);
    return filterTextModels(ids);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    logger.error("Custom AI models fetch error", { url, error });
    throw new HttpError(502, "모델 목록을 불러오는 중 오류가 발생했습니다.", "AI_MODELS_FETCH_FAILED");
  } finally {
    clearTimeout(timeout);
  }
};

const fetchOpenAiModels = async (apiKey: string): Promise<string[]> => {
  const client = new OpenAI({ apiKey });
  try {
    const ids: string[] = [];
    const page = await client.models.list();
    for await (const model of page) {
      ids.push(model.id);
    }
    return filterTextModels(ids);
  } catch (error) {
    logger.error("OpenAI models fetch error", { error });
    throw new HttpError(502, "OpenAI 모델 목록을 불러올 수 없습니다. API Key를 확인해주세요.", "AI_MODELS_FETCH_FAILED");
  }
};

const fetchAnthropicModels = async (apiKey: string): Promise<string[]> => {
  const client = new Anthropic({ apiKey });
  try {
    const ids: string[] = [];
    const page = await client.models.list();
    for await (const model of page) {
      ids.push(model.id);
    }
    return [...new Set(ids)].sort();
  } catch (error) {
    logger.error("Anthropic models fetch error", { error });
    throw new HttpError(502, "Claude 모델 목록을 불러올 수 없습니다. API Key를 확인해주세요.", "AI_MODELS_FETCH_FAILED");
  }
};

const fetchGeminiModels = async (apiKey: string): Promise<string[]> => {
  const ai = new GoogleGenAI({ apiKey });
  try {
    const ids: string[] = [];
    const pager = await ai.models.list();
    for await (const model of pager) {
      const actions = model.supportedActions ?? [];
      if (!actions.includes("generateContent")) continue;
      const name = model.name ?? "";
      const id = name.startsWith("models/") ? name.slice(7) : name;
      if (id) ids.push(id);
    }
    return [...new Set(ids)].sort();
  } catch (error) {
    logger.error("Gemini models fetch error", { error });
    throw new HttpError(502, "Gemini 모델 목록을 불러올 수 없습니다. API Key를 확인해주세요.", "AI_MODELS_FETCH_FAILED");
  }
};

export class MediaAiModelsService {
  getModels = async (_mediaUid: string, query: AiModelsQuery): Promise<AiModelsResponse> => {
    const { type, apiKey, apiUrl } = query;

    if (type === "NONE") {
      return { models: [] };
    }
    if (type === "OPENAI") {
      return { models: await fetchOpenAiModels(apiKey) };
    }
    if (type === "CLAUDE") {
      return { models: await fetchAnthropicModels(apiKey) };
    }
    if (type === "GEMINI") {
      return { models: await fetchGeminiModels(apiKey) };
    }

    if (!apiUrl) {
      throw new HttpError(400, "CUSTOM 타입은 API URL이 필요합니다.", "AI_MODELS_URL_REQUIRED");
    }
    return { models: await fetchCustomModels(apiUrl, apiKey) };
  };
}