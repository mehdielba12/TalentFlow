import { Component, inject, HostListener, effect, untracked } from '@angular/core';
import { LiveUpdates } from './core/live-updates';
import { QuickNavigationMenu } from './ui/quick-navigation';
import { QuickNavigation } from './ui/quick-navigation.store';
import { Icon } from './core/icon';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterOutlet } from '@angular/router';
import { TalentFlowState } from './core/state';
import { CandidateJournal } from './core/candidate-journal';
import { DecisionRoom } from './core/decision-room';
import { PassportPicker } from './core/passport-picker';
import { ApplicationPassport } from './core/application-passport';
import { UI } from './ui/components';
import { Sidebar } from './ui/sidebar';
import { Topbar } from './ui/topbar';
import { ThemeService } from './ui/theme';
@Component({
  selector: 'app-root',
  imports: [
    CommonModule,
    FormsModule,
    RouterOutlet,
    CandidateJournal,
    DecisionRoom,
    PassportPicker,
    ApplicationPassport,
    ...UI,
    Sidebar,
    Topbar,
    QuickNavigationMenu,
    Icon,
  ],
  templateUrl: './app.html',
  styleUrl: '../styles/application-shell.css',
})
export class App {
  readonly s = inject(TalentFlowState);
  readonly quick = inject(QuickNavigation);
  readonly theme = inject(ThemeService);
  readonly live = inject(LiveUpdates);
  constructor() {
    effect(() => {
      const revision = this.live.revision();
      if (revision && this.s.page() === 'dashboard')
        untracked(() => {
          void this.s.refresh().catch((e) => this.s.error.set(e.message));
        });
    });
  }
  contentHref() {
    return window.location.pathname + window.location.search + '#main-content';
  }
  focusMain(event: Event) {
    event.preventDefault();
    document.getElementById('main-content')?.focus();
  }
  readonly titles: Record<string, string> = {
    dashboard: 'Vue d’ensemble',
    jobs: 'Offres d’emploi',
    applications: 'Candidatures',
    interviews: 'Entretiens',
    users: 'Équipe',
    reports: 'Rapports',
    integrations: 'Calendriers',
    notifications: 'Notifications',
    settings: 'Paramètres',
    operations: 'Services',
  };
  @HostListener('document:keydown', ['$event']) keyboard(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (
        this.s.selected() ||
        this.s.applyJob() ||
        this.s.candidateSelection() ||
        (document.querySelector('[aria-modal="true"]') && !this.quick.open())
      )
        return;
      this.quick.open() ? this.quick.close() : this.quick.show();
      return;
    }
    this.s.modalKeyboard(e);
  }
}
