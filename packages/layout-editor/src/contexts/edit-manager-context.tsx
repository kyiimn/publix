import * as React from 'react';
import type { EditManager } from 'layout-element/react';

/**
 * 현재 LayoutEditor의 EditManager 인스턴스를 하위 컴포넌트에 제공하는 Context.
 *
 * EditManager가 문서별 인스턴스로 변경됨에 따라, 사이드바 패널이나
 * PlaceGunPanel 같은 하위 컴포넌트가 자기 문서의 EditManager에
 * 접근하려면 이 Context를 통해 받아야 한다.
 */
const EditManagerContext = React.createContext<EditManager | null>(null);

export type EditManagerProviderProps = {
  editManager: EditManager | null;
  children: React.ReactNode;
};

/**
 * @param props.editManager - 제공할 EditManager 인스턴스. `null`이면 자식에게 `null`이 전달된다.
 * @param props.children - Context 내부에 렌더링할 자식 노드.
 * @returns Context Provider JSX.
 */
export const EditManagerProvider = ({ editManager, children }: EditManagerProviderProps): React.ReactElement => {
  return (
    <EditManagerContext.Provider value={editManager}>
      {children}
    </EditManagerContext.Provider>
  );
};

/**
 * 현재 Context의 EditManager를 반환한다.
 *
 * @returns EditManager 인스턴스. LayoutEditor 외부에서 호출하면 `null`.
 * @throws {never} Context가 설정되지 않은 경우 에러를 던지지 않고 `null`을 반환한다.
 */
export const useEditManagerContext = (): EditManager | null => {
  return React.useContext(EditManagerContext);
};