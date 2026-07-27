import * as React from 'react';

type AdEditorActions = {
  close: () => void;
  unlock: () => void;
  save: () => void;
  press: () => void;
  unpress: () => void;
  copyToEdition: (targetEditionUid: string) => void;
};

type AdEditorDialogContextType = {
  openNewPageDialog: () => void;
  openOpenPageDialog: () => void;
  submitting: boolean;
  isEditing: boolean;
  isPressed: boolean;
  currentEditionUid: string;
  setPressedState: (pressed: boolean) => void;
  setCurrentEditionUid: (uid: string) => void;
  registerActions: (actions: AdEditorActions | null) => void;
};

const AdEditorDialogContext = React.createContext<AdEditorDialogContextType | null>(null);

/**
 * Provider for ad-editor sidebar/page actions.
 *
 * Dialog state lives in `ad-editor.tsx`. Editor actions (close, save, press,
 * unpress) are registered by `$uid.tsx` via `registerActions` so the sidebar
 * buttons can trigger them without prop drilling.
 *
 * @param children - child components
 * @param value - dialog action handlers and action registration
 * @returns context provider element
 */
export function AdEditorDialogProvider({
  children,
  value,
}: {
  children: React.ReactNode;
  value: AdEditorDialogContextType;
}): React.ReactElement {
  return (
    <AdEditorDialogContext.Provider value={value}>
      {children}
    </AdEditorDialogContext.Provider>
  );
}

/**
 * Consume the ad-editor context to trigger dialogs and editor actions.
 *
 * @returns dialog action handlers and action registration
 * @throws Error if used outside of `AdEditorDialogProvider`
 */
export function useAdEditorDialog(): AdEditorDialogContextType {
  const ctx = React.useContext(AdEditorDialogContext);
  if (!ctx) {
    throw new Error('useAdEditorDialog must be used within AdEditorDialogProvider');
  }
  return ctx;
}

/**
 * Hook for `$uid.tsx` to register ad-editor actions (close, save, press, unpress)
 * and receive the current documentData for the sidebar to use.
 *
 * @param register - registration function from context
 * @param actions - ad-editor actions to register, or null on unmount
 */
export function useAdEditorActions(
  register: (actions: AdEditorActions | null) => void,
  actions: AdEditorActions,
): void {
  React.useEffect(() => {
    register(actions);
    return () => register(null);
  }, [register, actions]);
}

export type { AdEditorActions };