import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { PanelsStateProvider, useEditorPanelState } from '../panel/panels-state-context';

describe('useEditorPanelState', () => {
  it('reads the stored state per key and leaves other keys undefined', () => {
    let aState: string | undefined;
    let bState: string | undefined;
    function Probe(): React.ReactElement {
      aState = useEditorPanelState<string>('a').state;
      bState = useEditorPanelState<string>('b').state;
      return <span />;
    }
    render(
      <PanelsStateProvider panelStates={{ a: 'value-a' }} onPanelStateChange={(): void => {}}>
        <Probe />
      </PanelsStateProvider>,
    );
    expect(aState).toBe('value-a');
    expect(bState).toBeUndefined();
  });

  it('setState forwards (key, value) to onPanelStateChange', () => {
    const onPanelStateChange = vi.fn();
    let setState: ((value: string) => void) | undefined;
    function Probe(): React.ReactElement {
      setState = useEditorPanelState<string>('a').setState;
      return <span />;
    }
    render(
      <PanelsStateProvider panelStates={{}} onPanelStateChange={onPanelStateChange}>
        <Probe />
      </PanelsStateProvider>,
    );
    setState?.('value-a');
    expect(onPanelStateChange).toHaveBeenCalledWith('a', 'value-a');
  });

  it('returns undefined and a no-throw setState outside a provider', () => {
    let state: string | undefined;
    let setState: ((value: string) => void) | undefined;
    function Probe(): React.ReactElement {
      const hook = useEditorPanelState<string>('a');
      state = hook.state;
      setState = hook.setState;
      return <span />;
    }
    render(<Probe />);
    expect(state).toBeUndefined();
    expect(() => setState?.('value-a')).not.toThrow();
  });
});
