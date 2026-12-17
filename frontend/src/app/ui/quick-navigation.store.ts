import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class QuickNavigation {
  readonly open = signal(false);
  private previous: HTMLElement | null = null;
  show() {
    this.previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.open.set(true);
  }
  close(restore = true) {
    this.open.set(false);
    const previous = this.previous;
    if (restore)
      setTimeout(() => {
        if (!this.open() && previous?.isConnected && !document.querySelector('[aria-modal="true"]'))
          previous.focus({ preventScroll: true });
      }, 0);
  }
}
