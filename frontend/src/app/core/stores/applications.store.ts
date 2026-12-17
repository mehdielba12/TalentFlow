import { Injectable, inject, signal, effect } from '@angular/core';
import { ApiService } from '../api';
import { Application, History, PageResult } from '../models';
import { SessionStore } from './session.store';
import type { PassportSelection } from '../passport-models';
@Injectable({ providedIn: 'root' })
export class ApplicationsStore {
  private api = inject(ApiService);
  private session = inject(SessionStore);
  readonly items = signal<Application[]>([]);
  readonly candidateItems = signal<Application[]>([]);
  readonly history = signal<History[]>([]);
  readonly candidateHistory = signal<History[]>([]);
  readonly revision = signal(0);
  readonly total = signal(0);
  constructor() {
    effect(() => {
      this.session.scope();
      this.items.set([]);
      this.candidateItems.set([]);
      this.history.set([]);
      this.candidateHistory.set([]);
      this.total.set(0);
    });
  }
  async change(a: Application, status: string, note = '') {
    await this.api.request(`/applications/${a.id}/status`, 'PATCH', {
      status,
      version: a.version,
      note,
    });
    this.revision.update((v) => v + 1);
    return this.api.request<Application>(`/applications/${a.id}`);
  }
  async loadCandidate() {
    const page = await this.api.request<PageResult<Application>>(
      '/candidate/lists/applications?pageSize=10',
    );
    this.candidateItems.set(page.items);
  }
  async loadHistory(id: string, candidate = false) {
    const rows = await this.api.request<History[]>(
      `${candidate ? '/candidate' : ''}/applications/${id}/history`,
    );
    (candidate ? this.candidateHistory : this.history).set(rows);
  }
  apply(job: string, message: string, cvId: string, passport: PassportSelection | null = null) {
    return this.api.request(`/candidate/jobs/${job}/apply`, 'POST', { message, cvId, passport });
  }
  withdraw(a: Application) {
    return this.api.request(`/candidate/applications/${a.id}/withdraw`, 'POST', {
      version: a.version,
    });
  }
}
