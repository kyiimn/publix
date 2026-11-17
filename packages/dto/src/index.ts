// Central re-export for all DTOs, Zod schemas, and API type definitions.
// Each domain module re-exports: schema, inferred request types, response interfaces, enums.

// ── Shared ──────────────────────────────────────────────────────────
export * from "./shared/scope.schema.js";
export * from "./shared/pagination.schema.js";

// ── Company ─────────────────────────────────────────────────────────
export * from "./company/company.schema.js";
export * from "./company/company.response.js";
export * from "./company/company.enum.js";

// ── Admin: Company-scoped ────────────────────────────────────────────
export * from "./dept/dept.schema.js";
export * from "./dept/dept.response.js";

export * from "./user/user.schema.js";
export * from "./user/user.response.js";

export * from "./media/media.schema.js";
export * from "./media/media.response.js";
export * from "./media/media-ai.schema.js";
export * from "./media/media-ai.response.js";
export * from "./media/media-ai-models.schema.js";
export * from "./media/media-ai-chat.schema.js";

export * from "./font-info/font-info.schema.js";
export * from "./font-info/font-info.response.js";

export * from "./color-info/color-info.schema.js";
export * from "./color-info/color-info.response.js";

// ── TextStylePresetInfo (텍스트 스타일 프리셋) ──────────────────────
export * from "./text-style-preset/text-style-preset.schema.js";
export * from "./text-style-preset/text-style-preset.response.js";

// ── UnitInfo (조판 단위 설정) ───────────────────────────────────────
export * from "./unit-info/unit-info.enum.js";
export * from "./unit-info/unit-info.schema.js";
export * from "./unit-info/unit-info.response.js";

// ── Admin: Media-scoped ─────────────────────────────────────────────
export * from "./ad-info/ad-info.schema.js";
export * from "./ad-info/ad-info.response.js";

export * from "./ad/ad.schema.js";
export * from "./ad/ad.response.js";

export * from "./ad-region/ad-region.schema.js";
export * from "./ad-region/ad-region.response.js";

export * from "./region/region.schema.js";
export * from "./region/region.response.js";

export * from "./page/page.schema.js";
export * from "./page/page.response.js";

export * from "./edition/edition.schema.js";
export * from "./edition/edition.response.js";

export * from "./section/section.schema.js";
export * from "./section/section.response.js";

export * from "./page-struct/page-struct.schema.js";
export * from "./page-struct/page-struct.response.js";

export * from "./page-header/page-header.schema.js";
export * from "./page-header/page-header.response.js";

export * from "./page-template/page-template.schema.js";
export * from "./page-template/page-template.response.js";

export * from "./week-plan/week-plan.schema.js";
export * from "./week-plan/week-plan.response.js";

export * from "./page-plan/page-plan.schema.js";
export * from "./page-plan/page-plan.response.js";

export * from "./publish/publish.schema.js";
export * from "./publish/publish.response.js";

export * from "./holiday/holiday.schema.js";
export * from "./holiday/holiday.response.js";

export * from "./article/article.schema.js";
export * from "./article/article.response.js";

export * from "./image/image.schema.js";
export * from "./image/image.response.js";

export * from "./auth/auth.schema.js";
export * from "./auth/auth.response.js";

// ── Page Layout ─────────────────────────────────────────────────────
export * from "./page-layout/page-layout.schema.js";
export * from "./page-layout/page-layout.response.js";

// ── Page Layout Ad ──────────────────────────────────────────────────
export * from "./page-layout-ad/page-layout-ad.schema.js";
export * from "./page-layout-ad/page-layout-ad.response.js";

// ── Output Info ──────────────────────────────────────────────────────
export * from "./output-info/output-info.schema.js";
export * from "./output-info/output-info.response.js";

// ── Print Control ────────────────────────────────────────────────────
export * from "./print-control/print-control.schema.js";
export * from "./print-control/print-control.response.js";

// ── Proof Print Control ─────────────────────────────────────────────
export * from "./proof-print-control/proof-print-control.enum.js";
export * from "./proof-print-control/proof-print-control.schema.js";
export * from "./proof-print-control/proof-print-control.response.js";

// ── Printer Driver ───────────────────────────────────────────────────
export * from "./printer-driver/printer-driver.schema.js";
export * from "./printer-driver/printer-driver.response.js";

// ── Printer Info ─────────────────────────────────────────────────────
export * from "./printer-info/printer-info.enum.js";
export * from "./printer-info/printer-info.schema.js";
export * from "./printer-info/printer-info.response.js";

// ── Page Pattern ────────────────────────────────────────────────────
export * from "./page-pattern/page-pattern.schema.js";
export * from "./page-pattern/page-pattern.response.js";

// ── Editor: AI ──────────────────────────────────────────────────────
export * from "./editor/ai/fit-text.schema.js";

// ── Agent (MCP live session) ────────────────────────────────────────
export * from "./agent/live-session.schema.js";
export * from "./agent/summary.response.js";
export * from "./agent/layout-op.schema.js";
export * from "./agent/layout-op.response.js";
export * from "./agent/tool.schema.js";

// ── OAuth 2.1 (MCP authorization) ───────────────────────────────────
export * from "./oauth/scopes.js";
export * from "./oauth/oauth-client.schema.js";
export * from "./oauth/agent-grant.schema.js";
export * from "./oauth/agent-grant.response.js";