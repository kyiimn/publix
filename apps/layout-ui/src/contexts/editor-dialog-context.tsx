import * as React from 'react';

type EditorDialogContextType = {
  openNewPageDialog: () => void;
  openOpenPageDialog: () => void;
  submitting: boolean;
  isEditing: boolean;
  isPressed: boolean;
  currentEditionUid: string;
  setPressedState: (pressed: boolean) => void;
  setCurrentEditionUid: (uid: string) => void;
};

const EditorDialogContext = React.createContext<EditorDialogContextType | null>(null);

/**
 * Provider for editor sidebar actions and shared dialog state.
 *
 * After the route merge, editor actions (close, save, press, unpress,
 * copyToEdition) live directly in `editor.tsx` so the sidebar buttons
 * can call them without an indirection. The context only carries the
 * dialog state that both the sidebar and the intro/editor content need.
 *
 * @param children - child components
 * @param value - dialog action handlers and state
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
 * Consume the editor context to trigger dialogs and read shared state.
 *
 * @returns dialog action handlers and shared state
 * @throws Error if used outside of `EditorDialogProvider`
 */
export function useEditorDialog(): EditorDialogContextType {
  const ctx = React.useContext(EditorDialogContext);
  if (!ctx) {
    throw new Error('useEditorDialog must be used within EditorDialogProvider');
  }
  return ctx;
}