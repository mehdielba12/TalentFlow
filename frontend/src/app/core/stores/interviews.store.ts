import { Injectable, inject, signal, effect } from '@angular/core';
import { ApiService } from '../api';
import { Interview, Selector, PageResult } from '../models';
import { SessionStore } from './session.store';
@Injectable({ providedIn: 'root' })
export class InterviewsStore {
  private api = inject(ApiService);
  private session = inject(SessionStore);
  readonly items = signal<Interview[]>([]);
  readonly candidateItems = signal<Interview[]>([]);
  readonly candidates = signal<Selector[]>([]);
  readonly interviewers = signal<Selector[]>([]);
  readonly revision = signal(0);
  constructor() {
    effect(() => {
      this.session.scope();
      this.items.set([]);
      this.candidateItems.set([]);
      this.candidates.set([]);
      this.interviewers.set([]);
    });
  }
  async search(kind: 'candidates' | 'interviewers', q = '') {
    const scope = this.session.scope();
    const rows = await this.api.request<Selector[]>(
      `/selectors/${kind}?q=${encodeURIComponent(q)}`,
    );
    if (scope === this.session.scope()) this[kind].set(rows);
  }
  async mutate(path: string, method: string, input: unknown) {
    await this.api.request(path, method, input);
    this.revision.update((v) => v + 1);
  }
  async loadCandidate() {
    const page = await this.api.request<PageResult<Interview>>(
      '/candidate/lists/interviews?pageSize=10',
    );
    this.candidateItems.set(page.items);
  }
}
