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

  it('functional updater preserves sibling fields across back-to-back calls in the same tick', () => {
    const onPanelStateChange = vi.fn();
    let setState: ((value: Record<string, boolean> | ((prev: Record<string, boolean> | undefined) => Record<string, boolean>)) => void) | undefined;
    function Probe(): React.ReactElement {
      setState = useEditorPanelState<Record<string, boolean>>('info').setState;
      return <span />;
    }
    render(
      <PanelsStateProvider panelStates={{ info: { specOpen: true } }} onPanelStateChange={onPanelStateChange}>
        <Probe />
      </PanelsStateProvider>,
    );
    setState?.((prev) => ({ ...prev, contentOpen: false }));
    setState?.((prev) => ({ ...prev, specOpen: false }));
    expect(onPanelStateChange).toHaveBeenNthCalledWith(1, 'info', { specOpen: true, contentOpen: false });
    expect(onPanelStateChange).toHaveBeenNthCalledWith(2, 'info', { specOpen: false, contentOpen: false });
  });

  it('functional updater handles undefined initial state safely', () => {
    const onPanelStateChange = vi.fn();
    let setState: ((value: Record<string, boolean> | ((prev: Record<string, boolean> | undefined) => Record<string, boolean>)) => void) | undefined;
    function Probe(): React.ReactElement {
      setState = useEditorPanelState<Record<string, boolean>>('info').setState;
      return <span />;
    }
    render(
      <PanelsStateProvider panelStates={{}} onPanelStateChange={onPanelStateChange}>
        <Probe />
      </PanelsStateProvider>,
    );
    setState?.((prev) => ({ ...prev, contentOpen: false }));
    setState?.((prev) => ({ ...prev, specOpen: false }));
    expect(onPanelStateChange).toHaveBeenNthCalledWith(1, 'info', { contentOpen: false });
    expect(onPanelStateChange).toHaveBeenNthCalledWith(2, 'info', { contentOpen: false, specOpen: false });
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
