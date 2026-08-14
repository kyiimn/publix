import * as React from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { createLogger } from '@paper-gen/core';
import type { WizardProgress, UpsertWizardStateRequest, MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { fetchApi } from '@/lib/api';
import { Spotlight } from '@/components/setup-tour/spotlight';
import { TourPanel } from '@/components/setup-tour/tour-panel';
import { useTourState } from '@/components/setup-tour/use-tour-state';
import { TOUR_STEPS, type PresetContext, type PresetButtonConfig } from '@/components/setup-tour/tour-steps';
import { Button } from '@/components/ui/button';

const logger = createLogger('SetupTour');

export type SetupTourProps = {
  readonly onComplete: () => void;
};

type HeaderBoxElement = {
  appendChildData: (data: Record<string, unknown>) => void;
};

type LayoutDocumentElement = {
  items: HeaderBoxElement[];
};

const findNextStepWithDetect = (stepIndex: number): number | null => {
  for (let i = stepIndex + 1; i < TOUR_STEPS.length; i++) {
    const step = TOUR_STEPS[i];
    if (!step) continue;
    if (step.id === 'welcome' || step.id === 'complete') continue;
    if (step.required) return i;
  }
  return null;
};

const flattenSubSteps = (): {
  stepIndex: number;
  subStepIndex: number;
}[] => {
  const result: { stepIndex: number; subStepIndex: number }[] = [];
  for (let stepIndex = 0; stepIndex < TOUR_STEPS.length; stepIndex++) {
    const step = TOUR_STEPS[stepIndex];
    if (!step) continue;
    for (let subStepIndex = 0; subStepIndex < step.subSteps.length; subStepIndex++) {
      result.push({ stepIndex, subStepIndex });
    }
  }
  return result;
};

const FLAT_SUB_STEPS = flattenSubSteps();

const getFlatIndex = (stepIndex: number, subStepIndex: number): number => {
  return FLAT_SUB_STEPS.findIndex((s) => s.stepIndex === stepIndex && s.subStepIndex === subStepIndex);
};

const getSubStepFromFlat = (flatIndex: number): { stepIndex: number; subStepIndex: number } | null => {
  return FLAT_SUB_STEPS[flatIndex] ?? null;
};

export const SetupTour = ({ onComplete }: SetupTourProps): React.ReactElement => {
  const [stepIndex, setStepIndex] = React.useState(0);
  const [subStepIndex, setSubStepIndex] = React.useState(0);
  const [minimized, setMinimized] = React.useState(false);
  const [presetContext, setPresetContext] = React.useState<PresetContext | null>(null);
  const [headerInjected, setHeaderInjected] = React.useState(false);

  const navigate = useNavigate();
  const locationPath = useRouterState({ select: (s) => s.location.pathname });

  const { state, progress, saveState, deleteState, isLoading } = useTourState(true);

  React.useEffect(() => {
    let cancelled = false;
    const loadMedia = async (): Promise<void> => {
      try {
        const result = await fetchApi<MediaListResponse>('/admin/media?sortBy=mediaId&sortOrder=asc');
        const first = result?.items[0];
        if (!cancelled && first) {
          setPresetContext((prev) => ({ ...prev, mediaUid: first.uid }));
        }
      } catch (err) {
        logger.warn('Failed to load media for tour presets', { error: err instanceof Error ? err.message : String(err) });
      }
    };
    void loadMedia();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    if (!state) return;
    const targetStep = Math.min(state.currentStep, TOUR_STEPS.length - 1);
    setStepIndex(targetStep);
  }, [state]);

  const currentStep = TOUR_STEPS[stepIndex];
  const currentSubStep = currentStep?.subSteps[subStepIndex];
  const flatIndex = currentStep && currentSubStep ? getFlatIndex(stepIndex, subStepIndex) : 0;

  const persist = React.useCallback(
    async (nextStep: number, nextSubStep: number): Promise<void> => {
      try {
        const payload: UpsertWizardStateRequest = {
          currentStep: nextStep,
          completedSteps: state?.completedSteps ?? [],
        };
        await saveState(payload);
      } catch (err) {
        logger.warn('Failed to save tour state', { error: err instanceof Error ? err.message : String(err) });
      }
    },
    [saveState, state?.completedSteps],
  );

  const advance = React.useCallback(
    async (nextStep: number, nextSubStep: number): Promise<void> => {
      if (nextStep >= TOUR_STEPS.length) {
        await deleteState();
        onComplete();
        return;
      }
      setStepIndex(nextStep);
      setSubStepIndex(nextSubStep);
      setMinimized(false);
      await persist(nextStep, nextSubStep);
    },
    [deleteState, onComplete, persist],
  );

  const goNext = React.useCallback((): void => {
    const currentFlat = getFlatIndex(stepIndex, subStepIndex);
    const nextFlat = currentFlat + 1;
    const next = getSubStepFromFlat(nextFlat);
    if (!next) {
      void advance(TOUR_STEPS.length, 0);
      return;
    }
    void advance(next.stepIndex, next.subStepIndex);
  }, [advance, stepIndex, subStepIndex]);

  const goPrev = React.useCallback((): void => {
    const currentFlat = getFlatIndex(stepIndex, subStepIndex);
    const prevFlat = Math.max(0, currentFlat - 1);
    const prev = getSubStepFromFlat(prevFlat);
    if (!prev) return;
    void advance(prev.stepIndex, prev.subStepIndex);
  }, [advance, stepIndex, subStepIndex]);

  const skipStep = React.useCallback((): void => {
    const nextRequired = findNextStepWithDetect(stepIndex);
    if (nextRequired === null) {
      void advance(TOUR_STEPS.length, 0);
      return;
    }
    void advance(nextRequired, 0);
  }, [advance, stepIndex]);

  const closeTour = React.useCallback((): void => {
    void persist(stepIndex, subStepIndex);
    setMinimized(true);
  }, [persist, stepIndex, subStepIndex]);

  const handlePresetClick = React.useCallback(
    async (preset: PresetButtonConfig): Promise<void> => {
      if (!presetContext) {
        logger.warn('Preset context not ready');
        return;
      }
      const body = preset.buildBody(presetContext);
      const payload = { ...body, mediaUid: presetContext.mediaUid };
      await fetchApi(preset.endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    [presetContext],
  );

  const injectDefaultHeader = React.useCallback((): void => {
    if (headerInjected) return;
    const docEl = document.querySelector('x-layout-document') as LayoutDocumentElement | null;
    if (!docEl || !Array.isArray(docEl.items)) return;
    const headerBox = docEl.items.find((box) => 'role' in box && (box as unknown as { role: string }).role === 'header');
    if (!headerBox) return;
    headerBox.appendChildData({
      type: 'box',
      position: 'absolute',
      left: 0,
      top: 0,
      width: 20,
      height: 10,
      children: {
        type: 'paragraph',
        content: '$SECPG$',
        textStyle: { fontSize: 5.5 },
        paragraphStyle: { verticalAlign: 'bottom', lineGap: 1 },
      },
    });
    setHeaderInjected(true);
  }, [headerInjected]);

  React.useEffect(() => {
    if (!currentSubStep) return;
    if (currentStep?.id === 'header' && currentSubStep.id === 'header-edit') {
      if (!locationPath.startsWith('/planner/header/')) return;
      const timer = window.setTimeout(() => {
        try {
          injectDefaultHeader();
        } catch (err) {
          logger.warn('Failed to inject default header', { error: err instanceof Error ? err.message : String(err) });
        }
      }, 500);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [currentStep, currentSubStep, locationPath, injectDefaultHeader]);

  React.useEffect(() => {
    if (!currentSubStep || !currentSubStep.detectCondition || !progress) return;
    if (currentSubStep.detectCondition(progress)) {
      const timer = window.setTimeout(() => {
        goNext();
      }, 300);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [currentSubStep, progress, goNext]);

  React.useEffect(() => {
    if (!currentStep) return;
    const nextSubStep = currentStep.subSteps[subStepIndex + 1];
    if (!nextSubStep?.expectedPath) return;
    if (nextSubStep.expectedPath.endsWith('/$uid')) return;

    const expected = nextSubStep.expectedPath;
    if (locationPath === expected || locationPath.startsWith(expected + '/')) {
      setSubStepIndex(subStepIndex + 1);
    }
  }, [locationPath, currentStep, subStepIndex]);

  if (isLoading || !currentStep || !currentSubStep) {
    return <></>;
  }

  const totalSteps = TOUR_STEPS.length - 1;
  const displayStep = stepIndex;
  const isLast = stepIndex === TOUR_STEPS.length - 1;
  const isOptional = !currentStep.required;
  const isWelcome = currentStep.id === 'welcome';

  if (minimized && !isWelcome) {
    return (
      <Button
        className="fixed bottom-4 right-4 z-[10000]"
        onClick={() => setMinimized(false)}
      >
        시스템 초기화 투어
      </Button>
    );
  }

  if (isWelcome) {
    return (
      <div className="fixed inset-0 z-[10001] flex items-center justify-center bg-black/60 backdrop-blur-sm">
        <div className="max-w-lg rounded-xl bg-popover p-8 shadow-2xl ring-1 ring-foreground/10">
          <h2 className="text-2xl font-bold mb-4">{currentStep.title}</h2>
          <p className="text-base text-muted-foreground mb-8">{currentSubStep.description}</p>
          <div className="flex justify-end">
            <Button size="lg" onClick={goNext}>
              시작하기
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <Spotlight
        targetSelector={currentSubStep.spotlightTarget ?? null}
        blockSidebar={currentSubStep.blockSidebar}
      />
      <TourPanel
        step={currentStep}
        subStep={currentSubStep}
        stepIndex={displayStep}
        totalSteps={totalSteps}
        subStepIndex={subStepIndex}
        subStepTotal={currentStep.subSteps.length}
        onPrev={goPrev}
        onNext={goNext}
        onSkip={isOptional && !isLast ? skipStep : () => undefined}
        onClose={closeTour}
        onPresetClick={handlePresetClick}
        isOptional={isOptional}
        isLast={isLast}
      />
    </>
  );
};
