import { Injectable, inject, signal, effect } from '@angular/core';
import { ApiService } from '../api';
import { AdminUser, Invitation, MailNotification } from '../models';
import { SessionStore } from './session.store';
@Injectable({ providedIn: 'root' })
export class InvitationsStore {
  private api = inject(ApiService);
  private session = inject(SessionStore);
  readonly users = signal<AdminUser[]>([]);
  readonly invitations = signal<Invitation[]>([]);
  readonly mail = signal<MailNotification[]>([]);
  constructor() {
    effect(() => {
      this.session.scope();
      this.users.set([]);
      this.invitations.set([]);
      this.mail.set([]);
    });
  }
  async load() {
    const scope = this.session.scope();
    const [invitations, mail] = await Promise.all([
      this.api.request<Invitation[]>('/admin/invitations'),
      this.api.request<MailNotification[]>('/admin/notifications'),
    ]);
    if (scope !== this.session.scope()) return;
    // Team rows are read by the paginated screen; changing this key invalidates that list.
    this.users.set([]);
    this.invitations.set(invitations);
    this.mail.set(mail);
  }
  async send(input: { name: string; email: string; role: string }) {
    await this.api.request('/admin/invitations', 'POST', input);
    await this.load();
  }
  async update(user: AdminUser, role: string, active: boolean) {
    await this.api.request(`/admin/users/${user.id}`, 'PATCH', {
      role,
      active,
      version: user.version,
    });
    await this.load();
  }
  async retry(id: string) {
    await this.api.request(`/admin/notifications/${id}/retry`, 'POST', {});
    await this.load();
  }
}
