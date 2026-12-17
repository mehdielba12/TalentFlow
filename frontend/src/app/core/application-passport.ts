import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ApiService } from './api';
import { SessionStore } from './stores/session.store';
import { Application } from './models';
import { PassportSelection, PassportSharing, PassportSnapshot } from './passport-models';
import { PassportContentView } from './passport-content';
import { PassportPicker } from './passport-picker';

@Component({
  selector: 'tf-application-passport',
  imports: [CommonModule, PassportContentView, PassportPicker],
  templateUrl: './application-passport.html',
  styleUrl: '../../styles/application-passport.css',
})
export class ApplicationPassport {
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionStore);
  application = input.required<Application>();
  staff = input(false);
  sharing = signal<PassportSharing | null>(null);
  displayed = signal<PassportSnapshot | null>(null);
  loading = signal(true);
  saving = signal(false);
  editing = signal(false);
  error = signal('');
  success = signal('');
  ready = signal(false);
  selection: PassportSelection | null = null;
  readonly closed = computed(() =>
    ['Hired', 'Rejected', 'Withdrawn'].includes(this.application().status),
  );
  private generation = 0;
  constructor() {
    effect((onCleanup) => {
      this.application().id;
      this.staff();
      this.session.scope();
      onCleanup(() => ++this.generation);
      this.sharing.set(null);
      this.displayed.set(null);
      this.editing.set(false);
      this.selection = null;
      this.success.set('');
      void this.load();
    });
  }
  get path() {
    return `${this.staff() ? '' : '/candidate'}/applications/${this.application().id}/passport`;
  }
  async load() {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      const result = await this.api.request<PassportSharing>(this.path);
      if (generation === this.generation) {
        this.sharing.set(result);
        this.displayed.set(result.latest);
      }
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  async show(id: string) {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      const snapshot = await this.api.request<PassportSnapshot>(this.path + '/' + id);
      if (generation === this.generation) this.displayed.set(snapshot);
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  async share() {
    if (!this.selection || !this.ready() || this.saving()) return;
    const generation = this.generation;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    try {
      await this.api.request(this.path, 'POST', this.selection);
      if (generation !== this.generation) return;
      this.editing.set(false);
      const next = this.generation + 1;
      await this.load();
      if (next === this.generation)
        this.success.set('Une nouvelle version datée a été partagée avec cette candidature.');
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
}
