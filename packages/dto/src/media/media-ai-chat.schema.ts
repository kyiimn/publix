/**
 * Shared types for AI chat interactions across all providers.
 * @module media/media-ai-chat
 */

export type AiChatRole = "system" | "user" | "assistant";

export type AiChatMessage = {
  role: AiChatRole;
  content: string;
};

export type AiChatOptions = {
  temperature?: number;
  maxTokens?: number;
};

export type AiChatUsage = {
  inputTokens?: number;
  outputTokens?: number;
};

export type AiChatResponse = {
  content: string;
  model: string;
  usage?: AiChatUsage;
};