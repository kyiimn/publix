import { describe, expect, it } from 'vitest';
import type {
  CMYKColor as CoreCMYKColor,
  ColorSwatchEntry as CoreColorSwatchEntry,
  InkManagerConfig as CoreInkManagerConfig,
  InkType as CoreInkType,
  LabColor as CoreLabColor,
  MixedInkComponent as CoreMixedInkComponent,
  PlacedSpotInkInfo as CorePlacedSpotInkInfo,
  PrintColorSpec as CorePrintColorSpec,
  SpotAlternateSpec as CoreSpotAlternateSpec,
  SpotInkOverride as CoreSpotInkOverride,
} from '@publix/core';
import type {
  CMYKColor as LayoutCMYKColor,
  ColorSwatchEntry as LayoutColorSwatchEntry,
  InkManagerConfig as LayoutInkManagerConfig,
  InkType as LayoutInkType,
  LabColor as LayoutLabColor,
  MixedInkComponent as LayoutMixedInkComponent,
  PlacedSpotInkInfo as LayoutPlacedSpotInkInfo,
  PrintColorSpec as LayoutPrintColorSpec,
  SpotAlternateSpec as LayoutSpotAlternateSpec,
  SpotInkOverride as LayoutSpotInkOverride,
} from '../../../../layout-element/src/types/style/color.type';

const assertAssignable = <To, From extends To>(): true => true;

describe('color type parity — @publix/core ↔ layout-element', () => {
  it('keeps swatch and ink types bidirectionally assignable', () => {
    assertAssignable<LayoutCMYKColor, CoreCMYKColor>();
    assertAssignable<CoreCMYKColor, LayoutCMYKColor>();
    assertAssignable<LayoutLabColor, CoreLabColor>();
    assertAssignable<CoreLabColor, LayoutLabColor>();
    assertAssignable<LayoutInkType, CoreInkType>();
    assertAssignable<CoreInkType, LayoutInkType>();
    assertAssignable<LayoutSpotAlternateSpec, CoreSpotAlternateSpec>();
    assertAssignable<CoreSpotAlternateSpec, LayoutSpotAlternateSpec>();
    assertAssignable<LayoutSpotInkOverride, CoreSpotInkOverride>();
    assertAssignable<CoreSpotInkOverride, LayoutSpotInkOverride>();
    assertAssignable<LayoutInkManagerConfig, CoreInkManagerConfig>();
    assertAssignable<CoreInkManagerConfig, LayoutInkManagerConfig>();
    assertAssignable<LayoutPrintColorSpec, CorePrintColorSpec>();
    assertAssignable<CorePrintColorSpec, LayoutPrintColorSpec>();
    assertAssignable<LayoutPlacedSpotInkInfo, CorePlacedSpotInkInfo>();
    assertAssignable<CorePlacedSpotInkInfo, LayoutPlacedSpotInkInfo>();
    assertAssignable<LayoutColorSwatchEntry, CoreColorSwatchEntry>();
    assertAssignable<CoreColorSwatchEntry, LayoutColorSwatchEntry>();
    assertAssignable<LayoutMixedInkComponent, CoreMixedInkComponent>();
    assertAssignable<CoreMixedInkComponent, LayoutMixedInkComponent>();
    expect(true).toBe(true);
  });
});
