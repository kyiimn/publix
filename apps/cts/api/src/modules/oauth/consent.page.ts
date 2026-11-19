import type { Response } from "express";
import type { AgentScope } from "@publix/dto";
import { OAUTH_ISSUER } from "./config";

/**
 * Server-rendered OAuth pages.
 *
 * The consent screen is rendered by the API itself rather than an SPA route so
 * the flow depends only on the cookie the API already issued, and no additional
 * origin has to be trusted. Every interpolated value is escaped: `client_name`
 * comes from unauthenticated dynamic client registration.
 */

/**
 * Escapes text for HTML text and attribute contexts.
 *
 * @param value - Untrusted text.
 * @returns Escaped text.
 */
const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });

/**
 * Describes a scope set in product language.
 *
 * @param scopes - Granted scopes.
 * @returns A Korean phrase listing the effective permissions.
 */
const describeScopes = (scopes: readonly AgentScope[]): string => {
  if (scopes.includes("layout:write")) return "지면 읽기 및 편집";
  if (scopes.includes("layout:read")) return "지면 읽기";
  return "권한 없음";
};

/**
 * Shared document shell so every OAuth page looks the same.
 *
 * @param title - Page title.
 * @param body - Trusted HTML body (callers escape their own interpolations).
 * @returns Complete HTML document.
 */
const page = (title: string, body: string): string => `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
         font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: #f6f7f9; color: #16181d; }
  main { width: min(420px, calc(100vw - 32px)); background: #fff; border: 1px solid #e3e6ea; border-radius: 12px;
         padding: 28px; box-shadow: 0 8px 24px rgba(16, 24, 40, .06); }
  h1 { margin: 0 0 8px; font-size: 18px; }
  p { margin: 0 0 16px; font-size: 14px; line-height: 1.55; color: #444b57; }
  dl { margin: 0 0 20px; font-size: 14px; }
  dt { color: #6b7280; margin-top: 12px; }
  dd { margin: 4px 0 0; font-weight: 600; word-break: break-all; }
  .actions { display: flex; gap: 8px; }
  button { flex: 1; padding: 11px 14px; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; }
  .approve { border: 0; background: #1f6feb; color: #fff; }
  .deny { border: 1px solid #d0d5dd; background: #fff; color: #344054; }
  .note { margin-top: 18px; font-size: 12px; color: #8a919c; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;

/** Parameters shown on the consent screen. */
export type ConsentPageParams = {
  clientName: string;
  redirectHost: string;
  scopes: AgentScope[];
  sealed: string;
  csrf: string;
};

/**
 * Renders the consent screen.
 *
 * @param res - Express response.
 * @param params - Connector name, redirect host, scopes, and signed form values.
 * @returns Nothing; the page is sent.
 *
 * @example
 * ```typescript
 * renderConsentPage(res, { clientName, redirectHost, scopes, sealed, csrf });
 * ```
 */
export const renderConsentPage = (res: Response, params: ConsentPageParams): void => {
  const body = `
<h1>AI 서비스 연결 승인</h1>
<p><strong>${escapeHtml(params.clientName)}</strong>이(가) 회원님을 대신해 지면 편집 세션에 접근하려 합니다.</p>
<dl>
  <dt>연결 대상</dt><dd>${escapeHtml(params.redirectHost)}</dd>
  <dt>허용 범위</dt><dd>${escapeHtml(describeScopes(params.scopes))}</dd>
</dl>
<form method="post" action="/authorize/confirm">
  <input type="hidden" name="sealed" value="${escapeHtml(params.sealed)}">
  <input type="hidden" name="csrf" value="${escapeHtml(params.csrf)}">
  <div class="actions">
    <button class="deny" type="submit" name="decision" value="deny">거부</button>
    <button class="approve" type="submit" name="decision" value="approve">승인</button>
  </div>
</form>
<p class="note">승인하면 이 브라우저의 로그인 세션과는 별개로, 위 서비스 전용 접근 권한이 발급됩니다.
언제든지 publix의 MCP 관리 화면에서 연결을 해제할 수 있습니다.</p>`;

  res.status(200).type("html").send(page("AI 서비스 연결 승인", body));
};

/**
 * Renders the "no live session" page.
 *
 * The OAuth flow must never start a login: doing so would create or rotate the
 * user's session, which the single-session policy does not tolerate. The user is
 * told to open the app first and retry.
 *
 * @param res - Express response.
 * @returns Nothing; the page is sent.
 *
 * @example
 * ```typescript
 * renderNeedLoginPage(res);
 * ```
 */
export const renderNeedLoginPage = (res: Response): void => {
  const body = `
<h1>로그인이 필요합니다</h1>
<p>이 브라우저에서 publix에 로그인된 상태여야 AI 서비스를 연결할 수 있습니다.
publix를 연 뒤 다시 시도해 주세요.</p>
<p><a href="${escapeHtml(OAUTH_ISSUER)}">publix 열기</a></p>
<p class="note">보안을 위해 이 화면에서는 로그인을 대신 진행하지 않습니다.</p>`;

  res.status(401).type("html").send(page("로그인이 필요합니다", body));
};

/**
 * Renders a terminal error page for configuration or internal failures.
 *
 * @param res - Express response.
 * @param status - HTTP status to send.
 * @param message - Korean description shown to the user.
 * @returns Nothing; the page is sent.
 *
 * @example
 * ```typescript
 * renderOAuthErrorPage(res, 500, "서버 설정 오류로 연결을 완료할 수 없습니다.");
 * ```
 */
export const renderOAuthErrorPage = (res: Response, status: number, message: string): void => {
  const body = `
<h1>연결을 완료할 수 없습니다</h1>
<p>${escapeHtml(message)}</p>`;

  res.status(status).type("html").send(page("연결 실패", body));
};
