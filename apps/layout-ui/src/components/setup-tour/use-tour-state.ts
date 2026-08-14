import * as React from 'react';
import { createLogger } from '@paper-gen/core';
import type { WizardProgress, WizardStateResponse, UpsertWizardStateRequest } from '@paper-gen/dto';
import { fetchApi } from '@/lib/api';

const logger = createLogger('SetupTourState');

const POLL_INTERVAL_MS = 3000;

export type UseTourStateResult = {
  readonly state: WizardStateResponse | null;
  readonly progress: WizardProgress | null;
  readonly saveState: (payload: UpsertWizardStateRequest) => Promise<void>;
  readonly deleteState: () => Promise<void>;
  readonly isLoading: boolean;
  readonly isActive: boolean;
};

export const useTourState = (active: boolean): UseTourStateResult => {
  const [state, setState] = React.useState<WizardStateResponse | null>(null);
  const [progress, setProgress] = React.useState<WizardProgress | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    const loadInitial = async (): Promise<void> => {
      try {
        const [stateResult, progressResult] = await Promise.all([
          fetchApi<WizardStateResponse>('/admin/wizard/state'),
          fetchApi<WizardProgress>('/admin/wizard/progress'),
        ]);
        if (!cancelled) {
          setState(stateResult ?? null);
          setProgress(progressResult ?? null);
        }
      } catch (err) {
        logger.warn('Failed to load tour initial state', { error: err instanceof Error ? err.message : String(err) });
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const tick = async (): Promise<void> => {
      try {
        const result = await fetchApi<WizardProgress>('/admin/wizard/progress');
        if (!cancelled) {
          setProgress(result ?? null);
        }
      } catch (err) {
        logger.warn('Failed to poll tour progress', { error: err instanceof Error ? err.message : String(err) });
      }
    };
    void tick();
    const intervalId = window.setInterval(() => {
      void tick();
    }, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [active]);

  const saveState = React.useCallback(async (payload: UpsertWizardStateRequest): Promise<void> => {
    await fetchApi<WizardStateResponse>('/admin/wizard/state', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    setState((prev) => {
      if (!prev) return prev;
      return { ...prev, currentStep: payload.currentStep, completedSteps: payload.completedSteps };
    });
  }, []);

  const deleteState = React.useCallback(async (): Promise<void> => {
    await fetchApi('/admin/wizard/state', { method: 'DELETE' });
    setState(null);
  }, []);

  return {
    state,
    progress,
    saveState,
    deleteState,
    isLoading,
    isActive: active,
  };
};
