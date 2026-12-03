import * as React from 'react';
import {
  LayoutDocument,
  LayoutProvider,
  normalizeDocumentData,
  useLayoutContext,
  type CMYKColorSet,
  type DocumentData,
  type NamedStyleDefinition,
  type ParagraphStyle,
  type TextStyle,
} from 'layout-element/react';
import { cn } from '@publix/ui';

export const TEXT_PREVIEW_PAGE_WIDTH = 60;
export const TEXT_PREVIEW_PAGE_HEIGHT = 120;

export const DEFAULT_PREVIEW_TEXT =
  '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다. 용기가 곧 주며. 것이다.\n' +
  '관현악이며, 방황하였으며. 날카로우나 없는 그러므로 봄바람이다. 것이다. 곧 너의 가지에 넣는 품에 튼튼하며. 타오르고 미묘한 새 불어 것이다. 굳세게 부패뿐이다, 미인을 같은 역사를 속에 있는 듣는다.\n' +
  '가치를 인간은 풀이 이상 하여도 없으면. 스며들어 이상 인간의 되는 크고 그것은 관현악이며, 피에 때까지 위하여서. 따뜻한 생생하며, 가진 끝까지 품고 만천하의 천지는 생생하며. 구하지 같은 노년에게서 열락의 이상의 있으며, 인간이 것이다. 품고 꽃이 수 싹이 이상이 쓸쓸하랴? 가치를 가치를 황금시대를 꾸며 작고 웅대한 것이다.';

export type TextStylePreviewBoxProps = {
  textStyle: Partial<TextStyle>;
  paragraphStyle: Partial<ParagraphStyle>;
  /** 명명 스타일 참조 이름 (문서 styles 또는 프리셋 해석용) */
  styleName?: string | undefined;
  /** 명명 스타일 정의 목록 (지정 시 styleName과 basedOn 체인 해석에 사용) */
  styles?: readonly NamedStyleDefinition[];
  /** 문서 색상 스와치 맵 */
  colors?: CMYKColorSet;
  /** 미리보기 문서 ID 접두사 */
  idPrefix?: string;
  className?: string;
};

const ReadyPreviewDocument = ({ data }: { data: DocumentData }): React.ReactElement => {
  const { ready } = useLayoutContext();
  if (!ready) {
    return <span className="text-sm text-muted-foreground">불러오는 중...</span>;
  }
  return <LayoutDocument data={data} />;
};

/**
 * 60×120mm 실시간 텍스트 스타일 미리보기 박스.
 * PageSettingDialog, PageAddPreview, DocumentSpecDialog, MasterPageDialog,
 * NamedStyleDialog, 어드민 프리셋 에디터가 단일 소스로 공유한다.
 */
export const TextStylePreviewBox = ({
  textStyle,
  paragraphStyle,
  styleName,
  styles,
  colors,
  idPrefix = 'text-preview',
  className,
}: TextStylePreviewBoxProps): React.ReactElement => {
  const previewData = React.useMemo((): DocumentData => {
    const cleanTs = textStyle as TextStyle;
    const cleanPs = paragraphStyle as ParagraphStyle;
    return normalizeDocumentData({
      width: TEXT_PREVIEW_PAGE_WIDTH,
      height: TEXT_PREVIEW_PAGE_HEIGHT,
      columns: 1,
      gap: 0,
      ...(styles && styles.length > 0 && { styles: [...styles] }),
      ...(colors && Object.keys(colors).length > 0 && { colors }),
      ...(styleName && { styleName }),
      paragraphStyle: cleanPs,
      textStyle: cleanTs,
      pages: [
        {
          id: `${idPrefix}-page`,
          width: TEXT_PREVIEW_PAGE_WIDTH,
          height: TEXT_PREVIEW_PAGE_HEIGHT,
          paddingTop: 2,
          paddingBottom: 2,
          paddingLeft: 2,
          paddingRight: 2,
          columns: 1,
          gap: 0,
          ...(styleName && { styleName }),
          paragraphStyle: cleanPs,
          textStyle: cleanTs,
          children: [
            {
              id: `${idPrefix}-frame`,
              type: 'frame',
              left: 0,
              top: 0,
              width: 1,
              height: 100,
              children: {
                id: `${idPrefix}-tf`,
                type: 'text-frame',
                content: DEFAULT_PREVIEW_TEXT,
                ...(styleName && { styleName }),
                paragraphStyle: cleanPs,
                textStyle: cleanTs,
              },
            },
          ],
        },
      ],
    });
  }, [textStyle, paragraphStyle, styleName, styles, colors, idPrefix]);

  return (
    <div
      className={cn(
        'flex items-center justify-center overflow-auto rounded-none border bg-muted/50 p-3',
        className,
      )}
    >
      <div
        style={{
          boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
          width: `${TEXT_PREVIEW_PAGE_WIDTH}mm`,
          height: `${TEXT_PREVIEW_PAGE_HEIGHT}mm`,
          overflow: 'hidden',
          flexShrink: 0,
        }}
      >
        <LayoutProvider>
          <ReadyPreviewDocument data={previewData} />
        </LayoutProvider>
      </div>
    </div>
  );
};
