import { Component, Directive, ElementRef, HostListener, inject, input } from '@angular/core';

/**
 * Pointer tilt for "relief" surfaces: at most --tilt-max (4°), spring return.
 * Mouse only; reduced motion neutralises it through the global [data-tilt] rule.
 */
@Directive({
  selector: '[tfTilt]',
  host: { 'data-tilt': '' },
})
export class TfTilt {
  readonly tfTilt = input<number | ''>('');
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private frame = 0;

  @HostListener('pointermove', ['$event']) move(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches)
      return;
    const host = this.element.nativeElement;
    const rect = host.getBoundingClientRect();
    const max = Number(this.tfTilt()) || 4;
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      host.classList.add('tilting');
      host.style.setProperty('--tx', `${(x * 2 * max).toFixed(2)}deg`);
      host.style.setProperty('--ty', `${(-y * 2 * max).toFixed(2)}deg`);
      host.style.setProperty('--glare-x', `${Math.round((x + 0.5) * 100)}%`);
      host.style.setProperty('--glare-y', `${Math.round((y + 0.5) * 100)}%`);
    });
  }

  @HostListener('pointerleave') leave() {
    cancelAnimationFrame(this.frame);
    const host = this.element.nativeElement;
    host.classList.remove('tilting');
    for (const name of ['--tx', '--ty', '--glare-x', '--glare-y']) host.style.removeProperty(name);
  }
}

/** A small ceramic plinth that lifts an icon, avatar or logo off the page. */
@Component({
  selector: 'tf-plinth',
  host: { class: 'plinth', '[attr.data-tone]': 'tone()' },
  template: `<ng-content />`,
})
export class TfPlinth {
  readonly tone = input<'brand' | 'accent' | 'quiet'>('brand');
}

/** The TalentFlow mark: an isometric rounded cube with the lime dot on its top face. */
@Component({
  selector: 'tf-logo',
  host: { class: 'tf-logo', '[class.animated]': 'animated()' },
  template: `<svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <path class="logo-left" d="M6 13.5 20 21.5V37L6 29Z" />
      <path class="logo-right" d="M34 13.5 20 21.5V37L34 29Z" />
      <path class="logo-top" d="M20 5.5 34 13.5 20 21.5 6 13.5Z" />
      <circle class="logo-dot" cx="20" cy="13.5" r="3.4" />
      <path class="logo-t" d="M11.2 21.6v2.6l2.6 1.5v5.4l2.4 1.4v-5.4l2.6 1.5v-2.6Z" />
    </svg>
    @if (wordmark()) {
      <span class="logo-word">TalentFlow</span>
    }`,
})
export class TfLogo {
  readonly wordmark = input(true);
  readonly animated = input(false);
}

export const DEPTH = [TfTilt, TfPlinth, TfLogo];
