import { Component, HostListener, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
import { QuickNavigation } from './quick-navigation.store';

interface Destination {
  label: string;
  detail: string;
  path: string;
  icon: string;
  keywords?: string;
}
@Component({
  selector: 'tf-quick-navigation',
  imports: [Icon],
  styleUrl: '../../styles/quick-navigation.css',
  template: `@if (menu.open()) {
    <div class="command-backdrop" (click)="backdrop($event)">
      <section
        class="command-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-title"
      >
        <header>
          <span class="command-mark"><tf-icon name="search" /></span>
          <div>
            <h2 id="command-title">Où souhaitez-vous aller ?</h2>
            <p>Recherchez une page ou une candidature.</p>
          </div>
          <button type="button" aria-label="Fermer la navigation rapide" (click)="menu.close()">
            Échap
          </button>
        </header>
        <label class="command-input"
          ><span class="sr-only">Rechercher dans la navigation</span
          ><input
            id="quick-nav-query"
            [value]="query()"
            (input)="update($event)"
            placeholder="Offres, entretiens, paramètres…"
            autocomplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="command-results"
            [attr.aria-activedescendant]="results().length ? 'command-option-' + active() : null"
        /></label>
        <div id="command-results" role="listbox" aria-label="Destinations" class="command-results">
          @for (item of results(); track item.path; let i = $index) {
            <button
              type="button"
              role="option"
              [id]="'command-option-' + i"
              [attr.aria-selected]="active() === i"
              (pointermove)="active.set(i)"
              (click)="choose(item)"
            >
              <span class="command-icon"><tf-icon [name]="item.icon" /></span
              ><span
                ><strong>{{ item.label }}</strong
                ><small>{{ item.detail }}</small></span
              ><span class="command-return" aria-hidden="true">↵</span>
            </button>
          } @empty {
            <p class="command-empty">
              Aucune page correspondante. Essayez « offres » ou « entretiens ».
            </p>
          }
        </div>
        @if (s.isStaff() && query().trim()) {
          <button class="command-search-action" (click)="searchCandidates()">
            <tf-icon name="people" /><span>Rechercher « {{ query() }} » dans les candidatures</span
            ><span aria-hidden="true">→</span>
          </button>
        }
        <footer>
          <span><kbd>↑</kbd><kbd>↓</kbd> parcourir</span><span><kbd>Entrée</kbd> ouvrir</span
          ><span><kbd>Échap</kbd> fermer</span>
        </footer>
      </section>
    </div>
  }`,
})
export class QuickNavigationMenu {
  readonly menu = inject(QuickNavigation);
  readonly s = inject(TalentFlowState);
  private readonly router = inject(Router);
  query = signal('');
  active = signal(0);
  private destinations = computed<Destination[]>(() => {
    const common: Destination[] = [
      {
        label: 'Offres et carrières',
        detail: 'Découvrir les opportunités',
        path: 'careers',
        icon: 'briefcase',
        keywords: 'public emploi',
      },
    ];
    if (this.s.isStaff()) {
      common.unshift(
        {
          label: 'Vue d’ensemble',
          detail: 'Activité et priorités du recrutement',
          path: 'dashboard',
          icon: 'dashboard',
        },
        {
          label: 'Offres d’emploi',
          detail: 'Gérer et publier les postes',
          path: 'jobs',
          icon: 'briefcase',
        },
        {
          label: 'Candidatures',
          detail: 'Répertoire des candidats et pipeline',
          path: 'applications',
          icon: 'people',
          keywords: 'dossier kanban cv',
        },
        {
          label: 'Entretiens',
          detail: 'Agenda et rencontres à venir',
          path: 'interviews',
          icon: 'calendar',
        },
        { label: 'Rapports', detail: 'Analyser les résultats', path: 'reports', icon: 'chart' },
        {
          label: 'Calendriers',
          detail: 'Disponibilités et intégrations',
          path: 'integrations',
          icon: 'calendar',
        },
      );
      if (this.s.isManager())
        common.push(
          {
            label: 'Équipe & notifications',
            detail: 'Membres, invitations et emails',
            path: 'users',
            icon: 'shield',
          },
          {
            label: 'Services',
            detail: 'Livraisons et sauvegardes',
            path: 'operations',
            icon: 'activity',
          },
        );
    } else if (this.s.isCandidate())
      common.unshift({
        label: 'Mon espace candidat',
        detail: 'Candidatures, documents et entretiens',
        path: 'candidate',
        icon: 'people',
      });
    if (this.s.session())
      common.push(
        {
          label: 'Notifications',
          detail: 'Vos dernières informations',
          path: 'notifications',
          icon: 'bell',
        },
        {
          label: 'Paramètres',
          detail: 'Compte, préférences et sécurité',
          path: 'settings',
          icon: 'settings',
        },
      );
    else
      common.push(
        {
          label: 'Se connecter',
          detail: 'Retrouver votre espace TalentFlow',
          path: 'login',
          icon: 'shield',
        },
        {
          label: 'Créer mon compte candidat',
          detail: 'Commencer votre parcours',
          path: 'register',
          icon: 'plus',
        },
      );
    return common;
  });
  results = computed(() => {
    const clean = (text: string) =>
      text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const query = clean(this.query().trim());
    return this.destinations().filter((item) =>
      clean(`${item.label} ${item.detail} ${item.keywords ?? ''}`).includes(query),
    );
  });
  constructor() {
    effect((cleanup) => {
      if (!this.menu.open()) return;
      this.query.set('');
      this.active.set(0);
      const timer = setTimeout(() => document.getElementById('quick-nav-query')?.focus(), 0);
      cleanup(() => clearTimeout(timer));
    });
  }
  update(event: Event) {
    this.query.set((event.target as HTMLInputElement).value);
    this.active.set(0);
  }
  backdrop(event: MouseEvent) {
    if (event.target === event.currentTarget) this.menu.close();
  }
  choose(item: Destination) {
    this.menu.close(false);
    this.s.go(item.path);
    setTimeout(() => document.getElementById('main-content')?.focus(), 0);
  }
  searchCandidates() {
    const q = this.query().trim();
    if (!this.s.isStaff() || !q) return;
    this.menu.close(false);
    void this.router
      .navigate(['/applications'], { queryParams: { q, page: 1, sort: 'newest' } })
      .then(() => {
        setTimeout(() => document.getElementById('main-content')?.focus(), 0);
      });
  }
  @HostListener('document:keydown', ['$event']) keyboard(event: KeyboardEvent) {
    if (!this.menu.open()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.menu.close();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const length = this.results().length;
      if (length)
        this.active.set((this.active() + (event.key === 'ArrowDown' ? 1 : -1) + length) % length);
      document
        .getElementById('command-option-' + this.active())
        ?.scrollIntoView({ block: 'nearest' });
    }
    if (event.key === 'Enter' && document.activeElement?.id === 'quick-nav-query') {
      event.preventDefault();
      const result = this.results()[this.active()];
      if (result) this.choose(result);
      else this.searchCandidates();
    }
    if (event.key === 'Tab') {
      const items = [
        ...document.querySelectorAll<HTMLElement>(
          '.command-dialog button:not(:disabled), .command-dialog input',
        ),
      ];
      if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault();
        items.at(-1)?.focus();
      } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
        event.preventDefault();
        items[0]?.focus();
      }
    }
  }
}
