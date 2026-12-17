import { Injectable, signal, inject, effect } from '@angular/core';
import { Application, Job } from '../models';
import { SessionStore } from './session.store';
@Injectable({ providedIn: 'root' })
export class UiStore {
  private session = inject(SessionStore);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly selected = signal<Application | null>(null);
  readonly candidateSelection = signal<Application | null>(null);
  readonly applyJob = signal<Job | null>(null);
  readonly recovery = signal<(() => void) | null>(null);
  readonly recoveryLabel = signal('Réessayer');
  readonly undo = signal<(() => Promise<void>) | null>(null);
  readonly viewUrls = new Map<string, string>();
  constructor() {
    effect(() => {
      this.session.scope();
      this.viewUrls.clear();
      this.close();
      this.undo.set(null);
    });
  }
  async action(work: () => Promise<void>, message = '') {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.success.set('');
    this.recovery.set(null);
    this.undo.set(null);
    try {
      await work();
      if (message) this.success.set(message);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Une erreur est survenue.');
    } finally {
      this.busy.set(false);
    }
  }
  close() {
    this.selected.set(null);
    this.candidateSelection.set(null);
    this.applyJob.set(null);
  }
}
