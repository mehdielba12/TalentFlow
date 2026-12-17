import { Component, effect, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from './api';
import { SessionStore } from './stores/session.store';
import { PageResult } from './models';

interface Policy {
  enabled: boolean;
  reminderDays: number;
  overdueDays: number;
  dayMask: number;
  startHour: number;
  endHour: number;
  holidays: string[];
  version: number;
}
interface Trigger {
  id: string;
  applicationId: string;
  cycle: number;
  kind: string;
  recipientCount: number;
  createdAt: string;
}

@Component({
  selector: 'tf-journey-automation',
  host: { '[class.configuration]': 'configuration()' },
  imports: [CommonModule, FormsModule],
  styleUrl: '../../styles/journey-automation.css',
  template: `<section class="automation" aria-label="Automatisation du parcours">
    @if (configuration() && policy(); as p) {
      <h3>Engagements et relances</h3>
      <p>
        Les relances suivent le fuseau de l’entreprise. Une seule alerte avant échéance et une seule
        alerte de retard sont créées par étape publiée.
      </p>
      <form (ngSubmit)="save()" #form="ngForm">
        <fieldset [disabled]="saving() || !session.isManager()">
          <label class="check-label"
            ><input type="checkbox" name="enabled" [(ngModel)]="p.enabled" />Activer les relances
            automatiques</label
          >
          <div class="automation-grid">
            <label
              >Rappel avant échéance (jours ouvrés)<input
                name="before"
                type="number"
                min="1"
                max="10"
                required
                [(ngModel)]="p.reminderDays"
            /></label>
            <label
              >Alerte après échéance (jours ouvrés)<input
                name="after"
                type="number"
                min="0"
                max="10"
                required
                [(ngModel)]="p.overdueDays"
            /></label>
            <label
              >Début des envois (heure)<input
                name="start"
                type="number"
                min="0"
                max="22"
                required
                [(ngModel)]="p.startHour"
            /></label>
            <label
              >Fin des envois (heure exclue)<input
                name="end"
                type="number"
                min="1"
                max="23"
                required
                [(ngModel)]="p.endHour"
            /></label>
          </div>
          <fieldset class="automation-days">
            <legend>Jours ouvrés</legend>
            @for (day of days; track day.bit) {
              <label class="check-label"
                ><input
                  type="checkbox"
                  [name]="'day' + day.bit"
                  [checked]="hasDay(day.bit)"
                  (change)="toggleDay(day.bit)"
                />{{ day.label }}</label
              >
            }
          </fieldset>
          <label
            >Jours exclus (AAAA-MM-JJ, un par ligne)<textarea
              name="holidays"
              [(ngModel)]="holidayText"
              rows="3"
              maxlength="4026"
            ></textarea>
          </label>
        </fieldset>
        <p>
          Les délais comptent des dates ouvrées, pas des heures travaillées. Les notifications de
          fin d’action apparaissent immédiatement ; leurs emails attendent la prochaine plage
          d’envoi.
        </p>
        @if (session.isManager()) {
          <button class="primary" [disabled]="saving() || form.invalid">
            Enregistrer les relances
          </button>
        }
      </form>
    }
    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }
    @if (success()) {
      <p class="notice success" role="status">{{ success() }}</p>
    }
    <button
      type="button"
      class="text-button"
      (click)="historyOpen.set(!historyOpen()); historyOpen() && loadEvents(1)"
    >
      Historique des déclenchements
    </button>
    @if (loading()) {
      <p role="status">Chargement des relances…</p>
    }
    @if (historyOpen() && events(); as list) {
      <ol>
        @for (event of list.items; track event.id) {
          <li>
            <strong>{{ labels[event.kind] }}</strong
            ><span
              >Étape publiée {{ event.cycle }} ·
              {{ event.createdAt | date: 'dd/MM/yyyy HH:mm' }}</span
            ><small
              >{{ event.recipientCount }} destinataire(s) selon les préférences. La création ne
              confirme pas la livraison d’un email.</small
            >
          </li>
        } @empty {
          <li>Aucun déclenchement enregistré.</li>
        }
      </ol>
      @if (list.total > list.pageSize) {
        <nav aria-label="Pagination des déclenchements">
          <button
            class="secondary"
            [disabled]="loading() || list.page === 1"
            (click)="loadEvents(list.page - 1)"
          >
            Précédent</button
          ><span>Page {{ list.page }}</span
          ><button
            class="secondary"
            [disabled]="loading() || list.page * list.pageSize >= list.total"
            (click)="loadEvents(list.page + 1)"
          >
            Suivant
          </button>
        </nav>
      }
    }
  </section>`,
})
export class JourneyAutomation {
  private api = inject(ApiService);
  readonly session = inject(SessionStore);
  applicationId = input<string | null>(null);
  configuration = input(false);
  policy = signal<Policy | null>(null);
  events = signal<PageResult<Trigger> | null>(null);
  error = signal('');
  success = signal('');
  loading = signal(false);
  saving = signal(false);
  historyOpen = signal(false);
  holidayText = '';
  readonly days = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map(
    (label, i) => ({ label, bit: 2 ** i }),
  );
  readonly labels: Record<string, string> = {
    BeforeDue: 'Rappel avant échéance',
    Overdue: 'Engagement en retard',
    CandidateCompleted: 'Action terminée par le candidat',
  };
  private generation = 0;
  private eventsRevision = 0;
  constructor() {
    effect(() => {
      this.session.scope();
      this.applicationId();
      const configuration = this.configuration();
      ++this.generation;
      ++this.eventsRevision;
      this.policy.set(null);
      this.events.set(null);
      this.historyOpen.set(false);
      this.error.set('');
      this.success.set('');
      this.loading.set(false);
      if (configuration) void this.loadPolicy();
    });
  }
  hasDay(bit: number) {
    return !!((this.policy()?.dayMask || 0) & bit);
  }
  toggleDay(bit: number) {
    this.policy.update((p) => (p ? { ...p, dayMask: p.dayMask ^ bit } : p));
  }
  async loadPolicy() {
    const generation = this.generation;
    try {
      const p = await this.api.request<Policy>('/journey/policy');
      if (generation === this.generation) {
        this.policy.set(p);
        this.holidayText = p.holidays.join('\n');
      }
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    }
  }
  async save() {
    const p = this.policy();
    if (!p || this.saving() || !this.session.isManager()) return;
    const holidays = this.holidayText.split(/\s+/).filter(Boolean);
    if (
      !p.dayMask ||
      p.startHour >= p.endHour ||
      holidays.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))
    ) {
      this.error.set('Vérifiez les jours, horaires et dates exclus.');
      return;
    }
    const generation = this.generation;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    try {
      await this.api.request('/journey/policy', 'PUT', { ...p, holidays });
      if (generation !== this.generation) return;
      await this.loadPolicy();
      if (generation === this.generation)
        this.success.set('Configuration des relances enregistrée.');
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async loadEvents(page: number) {
    const generation = this.generation,
      revision = ++this.eventsRevision;
    this.loading.set(true);
    this.error.set('');
    try {
      const list = await this.api.request<PageResult<Trigger>>(
        '/journey/events?page=' +
          page +
          (this.applicationId() ? '&application=' + this.applicationId() : ''),
      );
      if (generation === this.generation && revision === this.eventsRevision) this.events.set(list);
    } catch (e) {
      if (generation === this.generation && revision === this.eventsRevision)
        this.error.set((e as Error).message);
    } finally {
      if (generation === this.generation && revision === this.eventsRevision)
        this.loading.set(false);
    }
  }
}
