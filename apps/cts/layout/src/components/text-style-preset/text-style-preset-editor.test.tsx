import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FeaturesProvider, UnitProvider, resolveFeatures } from '@publix/layout-editor';
import type { MediaResponse, TextStylePresetResponse } from '@publix/cts-dto';
import { TextStylePresetEditor, type TextStylePresetEditorForm } from './text-style-preset-editor';

const MEDIAS: MediaResponse[] = [
  {
    uid: 'm-1',
    companyUid: 'c-1',
    companyName: '테스트 회사',
    mediaId: 1,
    name: '테스트 매체',
    pressNum: 1,
    serverJobTime: null,
    publishDays: [1, 2, 3, 4, 5],
    isUse: true,
    aiType: null,
  },
];

const FONTS = [{ name: 'Pretendard' }];
const COLORS = [{ name: 'black', cyan: 0, magenta: 0, yellow: 0, black: 100 }];

const makePreset = (
  uid: string,
  name: string,
  styleType: 'PARAGRAPH' | 'CHARACTER',
  basedOn?: string,
): TextStylePresetResponse => ({
  uid,
  mediaUid: 'm-1',
  companyUid: 'c-1',
  companyName: '테스트 회사',
  mediaName: '테스트 매체',
  styleType,
  name,
  sort: 0,
  isUse: true,
  data: {
    ...(basedOn !== undefined && { basedOn }),
    textStyle: { fontSize: 10 },
    paragraphStyle: {},
  },
  createdAt: new Date(),
  updatedAt: new Date(),
});

function Harness({
  initialForm,
  allPresets = [],
}: {
  initialForm: TextStylePresetEditorForm;
  allPresets?: TextStylePresetResponse[];
}): React.ReactElement {
  const [form, setForm] = React.useState<TextStylePresetEditorForm>(initialForm);
  return (
    <UnitProvider companyUid="">
      <FeaturesProvider features={resolveFeatures()}>
        <TextStylePresetEditor
        mode="edit"
        form={form}
        setForm={setForm}
        uid="p-1"
        mediaUid="m-1"
        medias={MEDIAS}
        onMediaChange={vi.fn()}
        allPresets={allPresets}
        submitting={false}
        fieldErrors={{}}
        formError={null}
        fontOptions={FONTS}
        colorOptions={COLORS}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />
      </FeaturesProvider>
    </UnitProvider>
  );
}

describe('TextStylePresetEditor', () => {
  afterEach(() => {
    cleanup();
  });
  it('hides paragraph categories and nextStyle in CHARACTER mode', () => {
    render(
      <Harness
        initialForm={{
          styleType: 'CHARACTER',
          name: '강조',
          sort: 0,
          isUse: true,
          textStyle: { fontSize: 12 },
          paragraphStyle: {},
        }}
      />,
    );

    expect(screen.getByRole('button', { name: /기본 문자 서식/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /고급 문자 서식/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /장식선·외곽선/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /들여쓰기·간격/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /글머리·번호/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /조판·금칙처리/ })).toBeNull();
    expect(screen.queryByText('다음 스타일')).toBeNull();
  });

  it('shows paragraph categories and nextStyle in PARAGRAPH mode and updates textStyle', () => {
    render(
      <Harness
        initialForm={{
          styleType: 'PARAGRAPH',
          name: '본문',
          sort: 0,
          isUse: true,
          textStyle: { fontSize: 10 },
          paragraphStyle: {},
        }}
        allPresets={[
          makePreset('p-1', '본문', 'PARAGRAPH'),
          makePreset('p-2', '리드', 'PARAGRAPH', '본문'),
          makePreset('p-3', '제목', 'PARAGRAPH'),
        ]}
      />,
    );

    expect(screen.getByRole('button', { name: /들여쓰기·간격/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /글머리·번호/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /조판·금칙처리/ })).toBeTruthy();
    expect(screen.getByText('다음 스타일')).toBeTruthy();

    // 크기 입력 변경 시 CategoryEditor가 form.textStyle을 갱신한다
    const sizeInput = screen.getByLabelText('크기');
    fireEvent.change(sizeInput, { target: { value: '14' } });
    expect((sizeInput as HTMLInputElement).value).toBe('14');
  });
});
