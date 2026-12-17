import { AdminUser } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ListToolbar } from '../core/list-toolbar';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
@Component({
  selector: 'tf-users',
  imports: [...UI, CommonModule, FormsModule, ListToolbar, Icon],
  templateUrl: './users.html',
  styleUrls: ['../../styles/administration.css', '../../styles/administration-team.css'],
})
export class UsersPage {
  readonly s = inject(TalentFlowState);
  items = signal<AdminUser[]>([]);
  total = signal(0);
  inviteOpen = signal(false);
  invitationState(usedAt: string | null, expiresAt: string) {
    return usedAt ? 'Utilisée' : Date.parse(expiresAt) <= Date.now() ? 'Expirée' : 'En attente';
  }
  async reload() {
    await this.s.action(() => this.s.loadAdmin());
  }
}
