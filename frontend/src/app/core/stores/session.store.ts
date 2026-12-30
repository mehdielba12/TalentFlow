import { Injectable, signal, computed } from '@angular/core';
import type { ApiService } from '../api';
export interface Session {
  id: string;
  name: string;
  role: string;
  companyId?: string | null;
  companyName?: string | null;
  /** Shared read-only visitor of the public showcase. */
  demo?: boolean;
}
@Injectable({ providedIn: 'root' })
export class SessionStore {
  readonly user = signal<Session | null>(null);
  readonly scope = computed(
    () => `${this.user()?.id || ''}:${this.user()?.companyId || ''}:${this.user()?.role || ''}`,
  );
  readonly isCandidate = computed(() => this.user()?.role === 'Candidate');
  readonly isManager = computed(() => this.user()?.role === 'Manager');
  readonly canWrite = computed(() => ['Manager', 'Recruiter'].includes(this.user()?.role || ''));
  clear() {
    this.user.set(null);
  }
  async restore(api: ApiService) {
    const scope = this.scope();
    try {
      const user = await api.request<Session>('/auth/me');
      if (scope === this.scope()) this.user.set(user);
    } catch (error) {
      if (scope !== this.scope()) return;
      if ((error as { status?: number }).status === 401) this.clear();
      else throw error;
    }
  }
  async login(api: ApiService, email: string, password: string) {
    this.user.set(await api.request<Session>('/auth/login', 'POST', { email, password }));
  }
  async logout(api: ApiService) {
    await api.request('/auth/logout', 'POST');
    this.clear();
  }
}
