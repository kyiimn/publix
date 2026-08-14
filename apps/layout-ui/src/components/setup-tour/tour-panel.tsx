import * as React from 'react';
import { X, Minus, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { TourStep, TourSubStep, PresetButtonConfig } from '@/components/setup-tour/tour-steps';

export type TourPanelProps = {
  readonly step: TourStep | null;
  readonly subStep: TourSubStep | null;
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly subStepIndex: number;
  readonly subStepTotal: number;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onSkip: () => void | undefined;
  readonly onClose: () => void;
  readonly onPresetClick: (preset: PresetButtonConfig) => Promise<void>;
  readonly isOptional: boolean;
  readonly isLast: boolean;
};

export const TourPanel = ({
  step,
  subStep,
  stepIndex,
  totalSteps,
  subStepIndex,
  subStepTotal,
  onPrev,
  onNext,
  onSkip,
  onClose,
  onPresetClick,
  isOptional,
  isLast,
}: TourPanelProps): React.ReactElement => {
  const [minimized, setMinimized] = React.useState(false);
  const [submitting, setSubmitting] = React.useState<string | null>(null);

  const handlePreset = async (preset: PresetButtonConfig): Promise<void> => {
    setSubmitting(preset.label);
    try {
      await onPresetClick(preset);
    } finally {
      setSubmitting(null);
    }
  };

  if (!step || !subStep) {
    return <></>;
  }

  return (
    <Card className="fixed bottom-4 right-4 z-[10000] w-[22rem] max-h-[70vh] flex flex-col shadow-2xl">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3 shrink-0">
        <CardTitle className="text-base font-semibold">
          Step {stepIndex}/{totalSteps}: {step.title}
          {subStepTotal > 1 && (
            <span className="ml-2 text-sm text-muted-foreground">
              ({subStepIndex + 1}/{subStepTotal})
            </span>
          )}
        </CardTitle>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="size-7" onClick={() => setMinimized((v) => !v)}>
            <Minus className="size-4" />
            <span className="sr-only">{minimized ? '펼치기' : '최소화'}</span>
          </Button>
          <Button variant="ghost" size="icon" className="size-7" onClick={onClose}>
            <X className="size-4" />
            <span className="sr-only">닫기</span>
          </Button>
        </div>
      </CardHeader>
      {!minimized && (
        <CardContent className="space-y-4 overflow-y-auto">
          <div>
            <p className="text-base font-medium">{subStep.title}</p>
            <p className="text-sm text-muted-foreground mt-2 leading-relaxed">{subStep.description}</p>
          </div>
          {subStep.presets && subStep.presets.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-muted-foreground">빠른 추가</p>
              <div className="flex flex-wrap gap-2">
                {subStep.presets.map((preset) => (
                  <Button
                    key={preset.label}
                    variant="outline"
                    onClick={() => void handlePreset(preset)}
                    disabled={submitting === preset.label}
                  >
                    {submitting === preset.label ? '추가 중...' : preset.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <div className="flex items-center justify-between pt-2">
            <Button variant="ghost" onClick={onPrev} disabled={stepIndex === 0 && subStepIndex === 0}>
              <ChevronLeft className="size-4 mr-1" />
              이전
            </Button>
            {isOptional && !isLast && (
              <Button variant="ghost" onClick={onSkip}>
                건너뛰기
              </Button>
            )}
            <Button onClick={onNext}>
              {isLast ? '완료' : '다음'}
              {!isLast && <ChevronRight className="size-4 ml-1" />}
            </Button>
          </div>
        </CardContent>
      )}
    </Card>
  );
};
