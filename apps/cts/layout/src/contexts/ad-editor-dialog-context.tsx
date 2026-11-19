import * as React from 'react';

type AdEditorDialogContextType = {
  openOpenPageDialog: () => void;
  submitting: boolean;
  isEditing: boolean;
  isPressed: boolean;
  currentEditionUid: string;
  setPressedState: (pressed: boolean) => void;
  setCurrentEditionUid: (uid: string) => void;
};

const AdEditorDialogContext = React.createContext<AdEditorDialogContextType | null>(null);

/**
 * Provider for ad-editor sidebar actions and shared dialog state.
 *
 * After the route merge, editor actions (close, save, press, unpress,
 * copyToEdition) live directly in `ad-editor.tsx` so the sidebar buttons
 * can call them without an indirection. The context only carries the
 * dialog state that both the sidebar and the intro/editor content need.
 *
 * @param children - child components
 * @param value - dialog action handlers and state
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
 * Consume the ad-editor context to trigger dialogs and read shared state.
 *
 * @returns dialog action handlers and shared state
 * @throws Error if used outside of `AdEditorDialogProvider`
 */
export function useAdEditorDialog(): AdEditorDialogContextType {
  const ctx = React.useContext(AdEditorDialogContext);
  if (!ctx) {
    throw new Error('useAdEditorDialog must be used within AdEditorDialogProvider');
  }
  return ctx;
}