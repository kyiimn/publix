import { fetchApi, buildQueryString } from '@/lib/api';
import type { AiStatusResponse, FitTextRequest, FitTextResponse } from '@paper-gen/dto';

/**
 * 매체에 AI 설정이 활성화되어 있는지 확인한다.
 *
 * @param mediaUid - 매체 고유 식별자
 * @returns `{ enabled: boolean }`
 * @throws ApiError on non-OK responses
 *
 * @example
 * const { enabled } = await getAiStatus(mediaUid);
 * if (!enabled) return;
 */
export const getAiStatus = async (mediaUid: string): Promise<AiStatusResponse> => {
  const data = await fetchApi<AiStatusResponse>(`/editor/ai/status${buildQueryString({ mediaUid })}`);
  if (!data) {
    return { enabled: false };
  }
  return data;
};

/**
 * 오버플로우가 발생한 단락의 원문과 렌더링 통계를 백엔드 AI 엔드포인트로 전송하여
 * 압축된 텍스트를 받아온다.
 *
 * @param dto - {@link FitTextRequest} (mediaUid, originalText, stats)
 * @returns {@link FitTextResponse} (content, model, usage)
 * @throws ApiError on non-OK responses
 *
 * @example
 * const res = await fitText({
 *   mediaUid,
 *   originalText: paragraph.model!.textContent as string,
 *   stats: { placed: { chars: 320, lines: 24 }, overflow: { hasOverflow: true, chars: 80, lines: 6 }, columnCount: 2 },
 * });
 * paragraph.data = { ...paragraph.data, content: res.content };
 */
export const fitText = async (dto: FitTextRequest): Promise<FitTextResponse> => {
  const data = await fetchApi<FitTextResponse>('/editor/ai/fit-text', {
    method: 'POST',
    body: JSON.stringify(dto),
  });
  if (!data) {
    throw new Error('fitText 응답이 비어 있습니다.');
  }
  return data;
};