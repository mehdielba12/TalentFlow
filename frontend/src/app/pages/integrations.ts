import { CalendarStatus, Availability } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { ApiService } from '../core/api';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
@Component({
  selector: 'tf-integrations',
  imports: [...UI, FormsModule, CommonModule, Icon],
  styleUrls: ['../../styles/administration.css', '../../styles/administration-integrations.css'],
  template: `<div class="admin-page integrations-page">
    <tf-page-header
      title="Calendriers & disponibilités"
      eyebrow="ESPACE DE TRAVAIL / CONNEXIONS"
      description="Un planning connecté pour des entretiens mieux organisés."
    >
      <button class="secondary" (click)="load()" [disabled]="loading() || s.busy()">
        <tf-icon name="activity" /> Actualiser
      </button>
    </tf-page-header>
    @if (error()) {
      <div class="notice error" role="alert">
        <p>{{ error() }}</p>
        <button class="secondary" (click)="load()" [disabled]="loading()">Réessayer</button>
      </div>
    }
    @if (loading()) {
      <p class="loading" role="status">Chargement de vos calendriers et disponibilités…</p>
    }
    <section class="integration-intro">
      <div class="admin-icon-tile"><tf-icon name="calendar" /></div>
      <div>
        <span class="admin-kicker">VOTRE PLANNING, CONNECTÉ</span>
        <h2>Moins de coordination. Plus de rencontres.</h2>
        <p>
          Connectez votre calendrier et déclarez vos disponibilités pour faciliter la planification.
        </p>
      </div>
      <span class="integration-local-time"
        ><tf-icon name="clock" /> Horaires dans votre fuseau local</span
      >
    </section>
    <section class="connections-section" aria-labelledby="calendar-connections-title">
      <div class="admin-section-heading">
        <div>
          <h2 id="calendar-connections-title">Google et Outlook</h2>
          <p class="muted">Vos entretiens sont synchronisés avec le calendrier connecté.</p>
        </div>
      </div>
      <div class="provider-grid">
        @for (p of status().providers; track p.provider) {
          <article class="panel provider-card" [class.provider-connected]="connected(p.provider)">
            <div class="provider-heading">
              <span
                class="provider-logo"
                [class.is-outlook]="
                  p.provider.toLowerCase().includes('microsoft') ||
                  p.provider.toLowerCase().includes('outlook')
                "
                aria-hidden="true"
                >{{ providerInitial(p.provider) }}</span
              ><span class="admin-status" [class.is-good]="connected(p.provider)">{{
                connected(p.provider) ? 'Connecté' : 'Non connecté'
              }}</span>
            </div>
            <h3>{{ providerName(p.provider) }}</h3>
            <p>
              {{
                connected(p.provider)
                  ? 'Vos entretiens sont synchronisés avec votre calendrier.'
                  : 'Retrouvez vos entretiens dans votre calendrier professionnel.'
              }}
            </p>
            <div class="provider-footer">
              @if (connected(p.provider)) {
                <span class="provider-state"><tf-icon name="check" /> Connexion active</span>
                @if (s.canWrite()) {
                  <button
                    class="secondary"
                    (click)="disconnect(p.provider)"
                    [disabled]="s.busy() || loading()"
                  >
                    Déconnecter et retirer les événements
                  </button>
                }
              } @else if (p.configured && s.canWrite()) {
                <a class="secondary" [href]="'/api/calendar/connect/' + p.provider"
                  >Connecter <tf-icon name="external"
                /></a>
              } @else if (!p.configured) {
                <span class="provider-setup"
                  ><tf-icon name="settings" /> Configuration OAuth requise</span
                >
              } @else {
                <span class="provider-setup"
                  ><tf-icon name="shield" /> Connexion réservée aux recruteurs</span
                >
              }
            </div>
          </article>
        } @empty {
          @if (!loading() && !error()) {
            <div class="panel">
              <tf-empty-state
                icon="calendar"
                title="Aucun fournisseur disponible"
                description="Contactez le responsable du déploiement pour configurer un calendrier."
              />
            </div>
          }
        }
      </div>
      <p class="admin-inline-note">
        <tf-icon name="shield" /> La déconnexion programme le retrait des événements créés par
        TalentFlow dans ce calendrier. Les entretiens restent dans l’application. Le suivi des
        suppressions est disponible dans Services.
      </p>
      @if (status().pending.length) {
        <div class="sync-pending">
          <tf-icon name="activity" />
          <div>
            <strong>{{ status().pending.length }} synchronisation(s) en attente</strong>
            <p>Les erreurs sont réessayées automatiquement.</p>
          </div>
          @if (s.canWrite()) {
            <button class="secondary" (click)="retry()" [disabled]="s.busy() || loading()">
              Réessayer la synchronisation
            </button>
          }
        </div>
      }
    </section>
    <section class="availability-section" aria-labelledby="availability-title">
      <div class="admin-section-heading">
        <div>
          <h2 id="availability-title">Disponibilités de l’équipe</h2>
          <p class="muted">Des créneaux clairs pour planifier les prochains échanges.</p>
        </div>
      </div>
      <div class="availability-layout" [class.is-readonly]="!s.canWrite()">
        @if (s.canWrite()) {
          <section class="panel availability-form">
            <div class="admin-heading-with-icon">
              <tf-icon name="plus" />
              <h3>Déclarer un créneau</h3>
            </div>
            <p class="muted">
              Ajoutez une plage pendant laquelle vous pouvez recevoir un candidat.
            </p>
            <form (ngSubmit)="add()" #availabilityForm="ngForm">
              <label
                >Début<input
                  type="datetime-local"
                  name="start"
                  [(ngModel)]="start"
                  required /></label
              ><label
                >Fin<input type="datetime-local" name="end" [(ngModel)]="end" required /></label
              ><button
                class="primary"
                [disabled]="s.busy() || loading() || availabilityForm.invalid"
              >
                Ajouter ma disponibilité
              </button>
            </form>
            <p class="availability-rule">
              <tf-icon name="shield" /> Sans créneau déclaré, seuls les conflits sont vérifiés. Dès
              qu’un créneau futur existe, vos entretiens doivent y entrer.
            </p>
          </section>
        }
        <section class="panel availability-list">
          <div class="admin-section-heading">
            <div>
              <h3>Créneaux à venir</h3>
              <p class="muted">Disponibilités déclarées par les membres de l’équipe.</p>
            </div>
            <tf-icon name="calendar" />
          </div>
          @for (a of slots(); track a.id) {
            <article class="availability-slot">
              <time class="slot-date" [attr.datetime]="a.starts_at"
                ><span>{{ a.starts_at | date: 'MMM' }}</span
                ><strong>{{ a.starts_at | date: 'dd' }}</strong></time
              >
              <div class="slot-details">
                <strong>{{ a.name }}</strong
                ><span
                  >{{ a.starts_at | date: 'dd/MM/yyyy HH:mm' }} —
                  {{ a.ends_at | date: 'dd/MM/yyyy HH:mm' }}</span
                >
              </div>
              @if (a.user_id === s.session()?.id) {
                <button
                  class="text-button"
                  (click)="remove(a.id)"
                  [disabled]="s.busy() || loading()"
                >
                  Supprimer
                </button>
              }
            </article>
          } @empty {
            @if (!loading()) {
              <div class="admin-quiet-empty">
                <tf-icon name="calendar" /><strong>Aucune disponibilité future déclarée.</strong>
                <p>
                  {{
                    s.canWrite()
                      ? 'Ajoutez votre premier créneau pour faciliter la planification.'
                      : 'Les prochains créneaux de votre équipe apparaîtront ici.'
                  }}
                </p>
              </div>
            }
          }
        </section>
      </div>
    </section>
  </div>`,
})
export class IntegrationsPage {
  readonly api = inject(ApiService);
  readonly s = inject(TalentFlowState);
  status = signal<CalendarStatus>({ providers: [], connections: [], pending: [] });
  slots = signal<Availability[]>([]);
  error = signal('');
  loading = signal(false);
  start = '';
  end = '';
  constructor() {
    void this.load();
  }
  connected(p: string) {
    return this.status().connections.some((c) => c.provider === p);
  }
  providerName(provider: string) {
    const key = provider.toLowerCase();
    return key.includes('google')
      ? 'Google Calendar'
      : key.includes('outlook') || key.includes('microsoft')
        ? 'Microsoft Outlook'
        : provider;
  }
  providerInitial(provider: string) {
    return this.providerName(provider) === 'Microsoft Outlook'
      ? 'O'
      : this.providerName(provider).charAt(0);
  }
  async load() {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    try {
      const [status, slots] = await Promise.all([
        this.api.request<CalendarStatus>('/calendar/status'),
        this.api.request<Availability[]>('/availability'),
      ]);
      this.status.set(status);
      this.slots.set(slots);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.loading.set(false);
    }
  }
  async add() {
    await this.s.action(async () => {
      await this.api.request('/availability', 'POST', {
        startsAt: new Date(this.start).toISOString(),
        endsAt: new Date(this.end).toISOString(),
      });
      this.error.set('');
      this.start = '';
      this.end = '';
      await this.load();
    }, 'Votre disponibilité a été ajoutée.');
  }
  async remove(id: string) {
    await this.s.action(async () => {
      await this.api.request('/availability/' + id, 'DELETE');
      await this.load();
    }, 'Disponibilité supprimée.');
  }
  async retry() {
    await this.s.action(async () => {
      await this.api.request('/calendar/retry', 'POST');
      await this.load();
    }, 'Synchronisation relancée.');
  }
  async disconnect(p: string) {
    await this.s.action(async () => {
      await this.api.request('/calendar/' + p, 'DELETE');
      await this.load();
    }, 'Calendrier déconnecté.');
  }
}
