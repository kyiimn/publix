import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { TooltipProvider } from '@publix/ui';
import { ImageStyleRibbonGroup } from './image-style-ribbon-group';
import type { PartialImageStyle } from '../dialog';

afterEach(() => {
  cleanup();
});

const renderRibbon = (
  imageStyle: PartialImageStyle | undefined,
  onImageStyleChange = vi.fn(),
  imageFrameCount = 1,
) => {
  render(
    <TooltipProvider>
      <ImageStyleRibbonGroup
        imageStyle={imageStyle}
        onImageStyleChange={onImageStyleChange}
        imageFrameCount={imageFrameCount}
        selectionKey="sel-1"
      />
    </TooltipProvider>,
  );
  return { onImageStyleChange };
};

describe('ImageStyleRibbonGroup — flip & individual rotation', () => {
  it('toggles flipX and flipY via RibbonToggleButton', () => {
    const { onImageStyleChange } = renderRibbon({
      objectFit: 'cover',
      textWrapMode: 'contour',
      flipX: false,
      flipY: true,
      rotation: 0,
    });

    const flipXBtn = screen.getByRole('button', { name: '이미지 좌우 반전' });
    const flipYBtn = screen.getByRole('button', { name: '이미지 상하 반전' });

    expect(flipXBtn.getAttribute('aria-pressed')).toBe('false');
    expect(flipYBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(flipXBtn);
    expect(onImageStyleChange).toHaveBeenCalledWith({ flipX: true });

    fireEvent.click(flipYBtn);
    expect(onImageStyleChange).toHaveBeenCalledWith({ flipY: false });
  });

  it('rotates by -90, +90, and resets to 0', () => {
    const { onImageStyleChange } = renderRibbon({
      objectFit: 'cover',
      textWrapMode: 'contour',
      flipX: false,
      flipY: false,
      rotation: 120,
    });

    fireEvent.click(screen.getByRole('button', { name: '이미지 시계 90도 회전' }));
    expect(onImageStyleChange).toHaveBeenCalledWith({ rotation: -150 });

    fireEvent.click(screen.getByRole('button', { name: '이미지 반시계 90도 회전' }));
    expect(onImageStyleChange).toHaveBeenCalledWith({ rotation: 30 });

    fireEvent.click(screen.getByRole('button', { name: '이미지 회전 초기화' }));
    expect(onImageStyleChange).toHaveBeenCalledWith({ rotation: 0 });
  });

  it('disables transform controls when imageStyle is undefined', () => {
    renderRibbon(undefined);
    expect((screen.getByRole('button', { name: '이미지 좌우 반전' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '이미지 상하 반전' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '이미지 시계 90도 회전' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '이미지 반시계 90도 회전' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('handles mixed multi-selection state (undefined flip/rotation) cleanly', () => {
    const onImageStyleChange = vi.fn();
    const { container } = render(
      <TooltipProvider>
        <ImageStyleRibbonGroup
          imageStyle={{
            objectFit: 'cover',
            textWrapMode: 'contour',
          }}
          onImageStyleChange={onImageStyleChange}
          imageFrameCount={2}
          selectionKey="sel-mixed"
        />
      </TooltipProvider>,
    );

    const flipXBtn = screen.getByRole('button', { name: '이미지 좌우 반전' });
    expect(flipXBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(flipXBtn);
    expect(onImageStyleChange).toHaveBeenCalledWith({ flipX: true });
    // rotation input (last input in ribbon group) should be empty when mixed
    const inputs = container.querySelectorAll('input');
    const rotInput = inputs[inputs.length - 1]!;
    expect(rotInput.value).toBe('');

    const resetBtn = screen.getByRole('button', { name: '이미지 회전 초기화' }) as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(false);
    fireEvent.click(resetBtn);
    expect(onImageStyleChange).toHaveBeenCalledWith({ rotation: 0 });
  });
});
