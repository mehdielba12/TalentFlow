import { TestBed } from '@angular/core/testing';
import { Component } from '@angular/core';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { TfLogo, TfTilt } from './depth';

@Component({
  imports: [TfTilt, TfLogo],
  template: `<article tfTilt></article>
    <tf-logo [wordmark]="false" />`,
})
class Host {}

const pointer = (type: string, pointerType: string, x = 90, y = 10) =>
  Object.assign(new Event(type), { pointerType, clientX: x, clientY: y });

describe('depth primitives', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  function setup() {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => (run(0), 1));
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('article') as HTMLElement;
    card.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
    return { fixture, card };
  }

  it('tilts toward the mouse within the maximum angle and springs back on leave', () => {
    const { card } = setup();
    expect(card.hasAttribute('data-tilt')).toBe(true);
    card.dispatchEvent(pointer('pointermove', 'mouse'));
    expect(card.classList).toContain('tilting');
    expect(parseFloat(card.style.getPropertyValue('--tx'))).toBeCloseTo(3.2);
    expect(Math.abs(parseFloat(card.style.getPropertyValue('--ty')))).toBeLessThanOrEqual(4);
    card.dispatchEvent(pointer('pointerleave', 'mouse'));
    expect(card.classList).not.toContain('tilting');
    expect(card.style.getPropertyValue('--tx')).toBe('');
  });

  it('ignores touch input', () => {
    const { card } = setup();
    card.dispatchEvent(pointer('pointermove', 'touch'));
    expect(card.style.getPropertyValue('--tx')).toBe('');
  });

  it('renders the cube mark without the wordmark when asked', () => {
    const { fixture } = setup();
    const logo = fixture.nativeElement.querySelector('tf-logo') as HTMLElement;
    expect(logo.querySelector('svg .logo-dot')).toBeTruthy();
    expect(logo.querySelector('.logo-word')).toBeNull();
  });
});
