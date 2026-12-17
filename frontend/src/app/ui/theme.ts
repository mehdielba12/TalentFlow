import { Injectable, signal, effect } from '@angular/core';
export type Theme = 'system' | 'light' | 'dark';
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly mode = signal<Theme>(this.saved());
  private saved(): Theme {
    try {
      const v = localStorage.getItem('talentflow-theme');
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch {
      return 'system';
    }
  }
  constructor() {
    effect(() => {
      const mode = this.mode();
      document.documentElement.dataset['theme'] = mode;
      try {
        localStorage.setItem('talentflow-theme', mode);
      } catch {}
    });
  }
  set(mode: string) {
    if (['system', 'light', 'dark'].includes(mode)) this.mode.set(mode as Theme);
  }
}
