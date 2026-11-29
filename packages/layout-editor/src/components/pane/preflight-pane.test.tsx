import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DocumentData } from 'layout-element/react';
import { PanelsStateProvider } from '../panel/panels-state-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures, NEWSPAPER_PROFILE, DTP_PROFILE } from '../features/features';
import { PreflightPane } from './preflight-pane';

afterEach(() => {
  cleanup();
});

const buildSampleDocumentWithIssues = (): DocumentData => ({
  width: 100,
  height: 150,
  columns: 4,
  gap: 0,
  outputMode: 'pages',
  paragraphStyle: { lineGap: 1.2, lineGapMode: 'ratio' },
  textStyle: { fontSize: 5 },
  pages: [
    {
      id: 'p1',
      pageNumber: 1,
      width: 100,
      height: 150,
      columns: 4,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      children: [
        // 1) 재단선 밖으로 잘리는 텍스트 (Error)
        {
          type: 'frame',
          id: 'f-clipped',
          position: 'absolute',
          left: -4,
          top: 10,
          width: 40,
          height: 15,
          children: {
            type: 'text-frame',
            id: 'tf-clipped',
            content: '재단선바깥잘림텍스트',
          },
        },
        // 2) 유효 해상도 150 DPI 이미지 -> 신문(150 DPI)에서는 통과, 일반 DTP(300 DPI)에서는 Warning
        {
          type: 'frame',
          id: 'f-150dpi-img',
          position: 'absolute',
          left: 10,
          top: 40,
          width: 80,
          height: 80,
          children: {
            type: 'image',
            id: 'img-150',
            url: 'https://example.com/test.jpg',
            dpi: 300,
            originalWidth: 40,
            originalHeight: 40,
            objectFit: 'cover',
          },
        },
        // 3) 빈 컨테이너 프레임 (Info)
        {
          type: 'frame',
          id: 'f-empty',
          position: 'absolute',
          left: 10,
          top: 130,
          width: 20,
          height: 10,
        },
      ],
    },
  ],
});

const StatefulPanelWrapper = ({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement => {
  const [panelStates, setPanelStates] = React.useState<Record<string, unknown>>({});
  const handleSetState = React.useCallback((key: string, value: unknown): void => {
    setPanelStates((prev) => ({ ...prev, [key]: value }));
  }, []);
  return (
    <PanelsStateProvider panelStates={panelStates} onPanelStateChange={handleSetState}>
      {children}
    </PanelsStateProvider>
  );
};

describe('PreflightPane', () => {
  it('renders initial empty state before running inspection and executes preflight on button click', () => {
    const doc = buildSampleDocumentWithIssues();
    render(
      <StatefulPanelWrapper>
        <PreflightPane pageData={doc} />
      </StatefulPanelWrapper>,
    );

    expect(screen.getByTestId('preflight-empty-initial')).toBeDefined();

    fireEvent.click(screen.getByTestId('preflight-run-button'));

    expect(screen.queryByTestId('preflight-empty-initial')).toBeNull();
    expect(screen.getByTestId('preflight-status-summary').textContent).toContain('오류 1건 검출');
    const items = screen.getAllByTestId('preflight-issue-item');
    expect(items.length).toBeGreaterThanOrEqual(3);
    // 최하단에 최종 검사 시각(월/일 시:분:초)이 표시된다
    expect(screen.getByTestId('preflight-timestamp').textContent).toMatch(
      /최종 검사 \d{2}\/\d{2} \d{2}:\d{2}:\d{2}/,
    );
  });

  it('filters issues by severity and category, and triggers onSelectIssue when an issue row is clicked', () => {
    const doc = buildSampleDocumentWithIssues();
    const onSelectIssue = vi.fn();

    render(
      <StatefulPanelWrapper>
        <PreflightPane pageData={doc} onSelectIssue={onSelectIssue} />
      </StatefulPanelWrapper>,
    );

    fireEvent.click(screen.getByTestId('preflight-run-button'));

    // 오류만 필터링
    fireEvent.click(screen.getByTestId('preflight-severity-error'));
    const errorItems = screen.getAllByTestId('preflight-issue-item');
    expect(errorItems).toHaveLength(1);
    expect(errorItems[0]?.getAttribute('data-rule-id')).toBe('text-clipped-pages-mode');

    // 클릭 시 onSelectIssue 콜백에 정확한 pageId, selectableFrameId 전달
    fireEvent.click(errorItems[0]!);
    expect(onSelectIssue).toHaveBeenCalledTimes(1);
    expect(onSelectIssue.mock.calls[0]?.[0]).toMatchObject({
      ruleId: 'text-clipped-pages-mode',
      pageId: 'p1',
      pageNumber: 1,
      frameId: 'f-clipped',
      selectableFrameId: 'f-clipped',
    });
  });

  it('신문 피처는 프로파일 선택기를 숨기고 신문 출력 기준으로만 검사한다', () => {
    const doc = buildSampleDocumentWithIssues();
    render(
      <FeaturesProvider features={resolveFeatures(NEWSPAPER_PROFILE)}>
        <StatefulPanelWrapper>
          <PreflightPane pageData={doc} />
        </StatefulPanelWrapper>
      </FeaturesProvider>,
    );

    // 선택지가 1개뿐이라 프로파일 선택기가 렌더되지 않는다
    expect(screen.queryByTestId('preflight-profile-newspaper')).toBeNull();
    expect(screen.queryByTestId('preflight-profile-dtp')).toBeNull();
    expect(screen.queryByTestId('preflight-profile-web')).toBeNull();

    // 신문 기준(150 DPI)으로 검사 -> 150 DPI 이미지는 경고로 검출되지 않는다
    fireEvent.click(screen.getByTestId('preflight-run-button'));
    expect(
      screen
        .getAllByTestId('preflight-issue-item')
        .some((el) => el.getAttribute('data-rule-id') === 'image-low-effective-dpi'),
    ).toBe(false);
  });

  it('DTP 피처는 일반DTP·웹디지털 프로파일만 노출하고 전환 시 재검사하며, 문서 변경 시 재검사 필요 배지를 표시한다', () => {
    const doc = buildSampleDocumentWithIssues();
    const { rerender } = render(
      <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
        <StatefulPanelWrapper>
          <PreflightPane pageData={doc} />
        </StatefulPanelWrapper>
      </FeaturesProvider>,
    );

    // 신문 출력 프로파일은 노출되지 않고, 일반DTP·웹디지털만 노출된다
    expect(screen.queryByTestId('preflight-profile-newspaper')).toBeNull();
    expect(screen.getByTestId('preflight-profile-dtp')).toBeDefined();
    expect(screen.getByTestId('preflight-profile-web')).toBeDefined();

    // 기본 일반DTP 프로파일(300 DPI)에서 검사 -> 150 DPI 이미지는 warning으로 검출된다
    fireEvent.click(screen.getByTestId('preflight-run-button'));
    expect(
      screen
        .getAllByTestId('preflight-issue-item')
        .some((el) => el.getAttribute('data-rule-id') === 'image-low-effective-dpi'),
    ).toBe(true);

    // 웹디지털 프로파일(72 DPI)로 전환 -> 자동 재검사되어 150 DPI 이미지 경고가 사라진다
    fireEvent.click(screen.getByTestId('preflight-profile-web'));
    expect(
      screen
        .getAllByTestId('preflight-issue-item')
        .some((el) => el.getAttribute('data-rule-id') === 'image-low-effective-dpi'),
    ).toBe(false);

    // pageData 참조 변경 시 '재검사 필요' 배지 노출 확인
    const modifiedDoc: DocumentData = { ...doc };
    rerender(
      <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
        <StatefulPanelWrapper>
          <PreflightPane pageData={modifiedDoc} />
        </StatefulPanelWrapper>
      </FeaturesProvider>,
    );
    expect(screen.getByTestId('preflight-stale-badge')).toBeDefined();
  });

  it('자동 토글 시 재검사 버튼을 비활성화하고, 디바운스 뒤 자동으로 검사한다', () => {
    vi.useFakeTimers();
    try {
      const doc = buildSampleDocumentWithIssues();
      const { rerender } = render(
        <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
          <StatefulPanelWrapper>
            <PreflightPane pageData={doc} />
          </StatefulPanelWrapper>
        </FeaturesProvider>,
      );

      // 자동 토글 ON -> 재검사 버튼 비활성화
      fireEvent.click(screen.getByTestId('preflight-auto-toggle'));
      expect((screen.getByTestId('preflight-run-button') as HTMLButtonElement).disabled).toBe(true);

      // 디바운스(3000ms) 경과 후 자동 시행 -> 결과 표시
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.getByTestId('preflight-status-summary')).toBeDefined();

      // 편집(pageData 참조 변경) -> stale 배지 노출 -> 디바운스 뒤 자동 재검사로 해소
      const modifiedDoc: DocumentData = { ...doc };
      rerender(
        <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
          <StatefulPanelWrapper>
            <PreflightPane pageData={modifiedDoc} />
          </StatefulPanelWrapper>
        </FeaturesProvider>,
      );
      expect(screen.getByTestId('preflight-stale-badge')).toBeDefined();
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.queryByTestId('preflight-stale-badge')).toBeNull();

      // 자동 토글 OFF -> 재검사 버튼 재활성화
      fireEvent.click(screen.getByTestId('preflight-auto-toggle'));
      expect((screen.getByTestId('preflight-run-button') as HTMLButtonElement).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
