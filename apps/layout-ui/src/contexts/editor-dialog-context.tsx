import * as React from 'react';

type EditorActions = {
  close: () => void;
  unlock: () => void;
  save: () => void;
  press: () => void;
  unpress: () => void;
  copyToEdition: (targetEditionUid: string) => void;
};

type EditorActionsRegistration = {
  actions: EditorActions | null;
  pressed: boolean;
  editionUid: string;
};

type EditorDialogContextType = {
  openNewPageDialog: () => void;
  openOpenPageDialog: () => void;
  submitting: boolean;
  isEditing: boolean;
  isPressed: boolean;
  currentEditionUid: string;
  setPressedState: (pressed: boolean) => void;
  setCurrentEditionUid: (uid: string) => void;
  registerActions: (registration: EditorActionsRegistration) => void;
};

const EditorDialogContext = React.createContext<EditorDialogContextType | null>(null);

/**
 * Provider for editor sidebar/page actions.
 *
 * Dialog state lives in `editor.tsx`. Editor actions (close, save, press,
 * unpress) are registered by `$uid.tsx` via `registerActions` so the sidebar
 * buttons can trigger them without prop drilling.
 *
 * @param children - child components
 * @param value - dialog action handlers and action registration
 * @returns context provider element
 */
export function EditorDialogProvider({
  children,
  value,
}: {
  children: React.ReactNode;
  value: EditorDialogContextType;
}): React.ReactElement {
  return (
    <EditorDialogContext.Provider value={value}>
      {children}
    </EditorDialogContext.Provider>
  );
}

/**
 * Consume the editor context to trigger dialogs and editor actions.
 *
 * @returns dialog action handlers and action registration
 * @throws Error if used outside of `EditorDialogProvider`
 */
export function useEditorDialog(): EditorDialogContextType {
  const ctx = React.useContext(EditorDialogContext);
  if (!ctx) {
    throw new Error('useEditorDialog must be used within EditorDialogProvider');
  }
  return ctx;
}

export type { EditorActions, EditorActionsRegistration };