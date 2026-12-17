import { Injectable, inject, signal, effect } from '@angular/core';
import { ApiService } from '../api';
import { DocumentRef } from '../models';
import { SessionStore } from './session.store';
import { Subject, debounceTime } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
@Injectable({ providedIn: 'root' })
export class DocumentsStore {
  private api = inject(ApiService);
  private session = inject(SessionStore);
  readonly items = signal<DocumentRef[]>([]);
  readonly selected = signal<{ id: string; filename: string }[]>([]);
  readonly search = new Subject<string>();
  constructor() {
    effect(() => {
      this.session.scope();
      this.items.set([]);
      this.selected.set([]);
    });
    // The HTTP interceptor presents failures and recovery; avoid an unhandled subscription rejection.
    this.search.pipe(debounceTime(300), takeUntilDestroyed()).subscribe((q) => {
      void this.load(q).catch(() => undefined);
    });
  }
  async load(q = '') {
    const scope = this.session.scope();
    const rows = await this.api.request<DocumentRef[]>(
      '/candidate/selectors/documents?q=' + encodeURIComponent(q),
    );
    if (scope === this.session.scope()) this.items.set(rows);
  }
  async open(application: string, candidate = false) {
    const rows = await this.api.request<{ id: string; filename: string }[]>(
      `${candidate ? '/candidate' : ''}/applications/${application}/documents`,
    );
    this.selected.set(rows);
  }
  upload(file: File, kind = 'CV') {
    const form = new FormData();
    form.append('file', file);
    form.append('kind', kind);
    return this.api.request<{ id: string }>('/candidate/documents', 'POST', form);
  }
  replace(id: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    return this.api.request(`/candidate/documents/${id}`, 'PUT', form);
  }
  delete(id: string) {
    return this.api.request(`/candidate/documents/${id}`, 'DELETE');
  }
  attach(application: string, documentId: string) {
    return this.api.request(`/candidate/applications/${application}/documents`, 'POST', {
      documentId,
    });
  }
}
