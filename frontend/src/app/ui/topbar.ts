import { Component, inject, input } from '@angular/core';
import { TalentFlowState } from '../core/state';
import { TfAvatar } from './components';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Icon } from '../core/icon';
import { ThemeService } from './theme';
import { LiveUpdates } from '../core/live-updates';
import { QuickNavigation } from './quick-navigation.store';
@Component({
  selector: 'tf-topbar',
  imports: [TfAvatar, FormsModule, Icon],
  template: ` <div class="workspace-topbar">
    <span class="breadcrumb"
      >Espace entreprise <span aria-hidden="true">/</span>
      <strong>{{ titles()[s.page()] }}</strong></span
    >
    <div class="topbar-tools">
      <button class="command-trigger" (click)="quick.show()" aria-label="Navigation rapide">
        <tf-icon name="dashboard" /><kbd>Ctrl K</kbd>
      </button>
      <span
        class="connection-indicator"
        role="status"
        aria-label="Synchronisation en temps réel"
        [class.is-connected]="live.connected()"
        ><span aria-hidden="true"></span
        >{{ live.connected() ? 'Temps réel actif' : 'Temps réel indisponible' }}</span
      >
      <form class="global-search" (ngSubmit)="search()">
        <tf-icon name="search" /><input
          aria-label="Recherche globale de candidatures"
          name="globalSearch"
          [(ngModel)]="query"
          placeholder="Rechercher un candidat…"
        /><button type="submit" aria-label="Lancer la recherche globale">↵</button>
      </form>
      <button
        class="topbar-icon-button"
        (click)="theme.set(theme.mode() === 'dark' ? 'light' : 'dark')"
        [attr.aria-label]="
          theme.mode() === 'dark' ? 'Activer le thème clair' : 'Activer le thème sombre'
        "
      >
        <tf-icon [name]="theme.mode() === 'dark' ? 'sun' : 'moon'" />
      </button>
      <button
        class="topbar-icon-button"
        (click)="s.go('notifications')"
        aria-label="Consulter les notifications"
      >
        <tf-icon name="bell" />
      </button>
      <span class="workspace-identity"
        ><span class="presence-dot" aria-hidden="true"></span
        >{{ s.session()?.companyName || s.dashboard()?.company
        }}<tf-avatar [name]="s.session()!.name"
      /></span>
    </div>
  </div>`,
})
export class Topbar {
  readonly s = inject(TalentFlowState);
  readonly quick = inject(QuickNavigation);
  readonly theme = inject(ThemeService);
  readonly live = inject(LiveUpdates);
  private readonly router = inject(Router);
  query = '';
  search() {
    if (this.query.trim())
      void this.router.navigate(['/applications'], {
        queryParams: { q: this.query.trim(), page: 1, sort: 'newest' },
      });
  }
  titles = input<Record<string, string>>({});
}
