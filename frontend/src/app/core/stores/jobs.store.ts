import { Injectable, inject, signal, effect } from '@angular/core';
import { ApiService } from '../api';
import { Job } from '../models';
import { SessionStore } from './session.store';
@Injectable({ providedIn: 'root' })
export class JobsStore {
  private api = inject(ApiService);
  private session = inject(SessionStore);
  readonly items = signal<Job[]>([]);
  readonly revision = signal(0);
  constructor() {
    effect(() => {
      this.session.scope();
      this.items.set([]);
    });
  }
  async save(
    draft: { title: string; location: string; description: string },
    original: Job | null,
  ) {
    await this.api.request(
      original ? `/jobs/${original.id}` : '/jobs',
      original ? 'PUT' : 'POST',
      original ? { ...draft, version: original.version } : draft,
    );
    this.revision.update((v) => v + 1);
  }
  async change(job: Job, state: string) {
    const updated = await this.api.request<Job>(`/jobs/${job.id}`, 'PATCH', {
      state,
      version: job.version,
    });
    this.revision.update((v) => v + 1);
    return updated;
  }
}
