import { Operations } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api';
import { Icon } from '../core/icon';
@Component({
  selector: 'tf-operations',
  imports: [...UI, CommonModule, RouterLink, Icon],
  styleUrls: ['../../styles/administration.css', '../../styles/administration-operations.css'],
  template: `<div class="admin-page operations-page">
    <tf-page-header
      title="État des services"
      eyebrow="ESPACE DE TRAVAIL / CONTINUITÉ"
      description="Gardez un œil sur les livraisons et les sauvegardes de TalentFlow."
      ><button class="secondary" (click)="load()" [disabled]="loading()">
        <tf-icon name="activity" /> Actualiser
      </button></tf-page-header
    >
    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }
    @if (loading()) {
      <p class="loading" role="status">Vérification des services…</p>
    }
    @if (data(); as d) {
      <section class="operations-summary" [class.needs-attention]="hasFailures()">
        <span class="operations-summary-icon"
          ><tf-icon [name]="hasFailures() ? 'activity' : 'check'"
        /></span>
        <div>
          <span class="admin-kicker">SUIVI DES LIVRAISONS</span>
          <h2>
            {{
              hasFailures()
                ? 'Des livraisons demandent votre attention.'
                : 'Aucun échec de livraison signalé.'
            }}
          </h2>
          <p>
            {{
              hasFailures()
                ? 'Consultez les files ci-dessous pour identifier les envois à relancer.'
                : 'Retrouvez ci-dessous les files d’emails et de synchronisation de votre entreprise.'
            }}
          </p>
        </div>
        @if (checkedAt(); as checked) {
          <span class="operations-checked"
            >Dernière vérification<strong>{{ checked | date: 'HH:mm:ss' }}</strong></span
          >
        }
      </section>
      <section aria-labelledby="delivery-title">
        <div class="admin-section-heading">
          <div>
            <h2 id="delivery-title">Files de livraison</h2>
            <p class="muted">État des envois de votre entreprise au moment de la vérification.</p>
          </div>
        </div>
        <div class="delivery-grid">
          <article class="panel delivery-card">
            <div class="admin-section-heading">
              <span class="admin-icon-tile"><tf-icon name="mail" /></span
              ><span
                class="admin-status"
                [class.is-good]="!(d.mail[0]?.failed ?? 0)"
                [class.is-warning]="!!d.mail[0]?.failed"
                >{{ (d.mail[0]?.failed ?? 0) > 0 ? 'À vérifier' : 'Aucun échec' }}</span
              >
            </div>
            <h3>Emails</h3>
            <p>Invitations et communications de recrutement.</p>
            <div class="delivery-counts">
              <div>
                <strong>{{ d.mail[0]?.pending ?? 0 }}</strong
                ><span>en attente</span>
              </div>
              <div [class.count-warning]="!!d.mail[0]?.failed">
                <strong>{{ d.mail[0]?.failed ?? 0 }}</strong
                ><span>en échec</span>
              </div>
            </div>
            <a routerLink="/users" class="admin-destination-link"
              >Voir le suivi des emails <tf-icon name="arrow"
            /></a>
          </article>
          <article class="panel delivery-card">
            <div class="admin-section-heading">
              <span class="admin-icon-tile"><tf-icon name="calendar" /></span
              ><span
                class="admin-status"
                [class.is-good]="!(d.calendar[0]?.failed ?? 0)"
                [class.is-warning]="!!d.calendar[0]?.failed"
                >{{ (d.calendar[0]?.failed ?? 0) > 0 ? 'À vérifier' : 'Aucun échec' }}</span
              >
            </div>
            <h3>Calendriers</h3>
            <p>Synchronisation des entretiens avec vos calendriers.</p>
            <div class="delivery-counts">
              <div [class.count-warning]="!!d.calendar[0]?.failed">
                <strong>{{ d.calendar[0]?.failed ?? 0 }}</strong
                ><span>synchronisation(s) en échec</span>
              </div>
            </div>
            <a routerLink="/integrations" class="admin-destination-link"
              >Gérer les connexions <tf-icon name="arrow"
            /></a>
          </article>
        </div>
      </section>
      <section class="panel">
        <h2>Suppressions des calendriers externes</h2>
        <p>
          Les suppressions sont conservées après la purge du dossier. Après un échec, reconnectez le
          calendrier si nécessaire puis relancez la tâche.
        </p>
        <ul>
          @for (item of deletions(); track item.id) {
            <li>
              <strong>{{ item.provider }}</strong> ·
              {{
                item.doneAt
                  ? 'Supprimé'
                  : item.attempts >= 8
                    ? 'Intervention requise'
                    : 'En attente'
              }}
              · {{ item.attempts }} tentative(s)
              @if (item.lastError) {
                <small>{{ item.lastError }}</small>
              }
              @if (!item.doneAt && item.attempts >= 8) {
                <button class="secondary" (click)="retryDeletion(item.id)" [disabled]="loading()">
                  Relancer la suppression
                </button>
              }
            </li>
          } @empty {
            <li>Aucune suppression enregistrée.</li>
          }
        </ul>
      </section>
      <section class="panel backup-panel">
        <div class="backup-introduction">
          <span class="admin-icon-tile"><tf-icon name="shield" /></span
          ><span class="admin-kicker">PROTECTION DES DONNÉES</span>
          <h2>Sauvegardes chiffrées</h2>
          <p>Dernières sauvegardes enregistrées sur le serveur.</p>
          <span class="backup-scope">Périmètre serveur</span>
        </div>
        <div class="backup-history">
          @for (b of d.backups; track b.created_at; let first = $first) {
            <div class="backup-record">
              <span class="backup-record-icon"><tf-icon name="check" /></span>
              <div>
                <strong>{{ b.created_at | date: 'dd/MM/yyyy' }}</strong
                ><span>{{ b.created_at | date: 'HH:mm' }}</span>
              </div>
              @if (first) {
                <span class="admin-status is-good">La plus récente</span>
              }
            </div>
          } @empty {
            <div class="admin-quiet-empty">
              <tf-icon name="shield" /><strong>Aucune sauvegarde automatique enregistrée.</strong>
              <p>Contactez le responsable du déploiement pour activer les sauvegardes.</p>
            </div>
          }
        </div>
      </section>
      <p class="admin-inline-note">
        <tf-icon name="activity" /> Ces informations reflètent les livraisons et sauvegardes
        enregistrées. Les alertes de cette démonstration restent locales.
      </p>
    }
  </div>`,
})
export class OperationsPage {
  readonly api = inject(ApiService);
  data = signal<Operations | null>(null);
  error = signal('');
  loading = signal(false);
  checkedAt = signal<Date | null>(null);
  deletions = signal<
    {
      id: string;
      provider: string;
      attempts: number;
      doneAt: string | null;
      lastError: string | null;
    }[]
  >([]);
  async retryDeletion(id: string) {
    this.error.set('');
    try {
      await this.api.request('/operations/calendar-deletions/' + id + '/retry', 'POST', {});
      await this.load();
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
  constructor() {
    void this.load();
  }
  hasFailures() {
    const d = this.data();
    return (d?.mail[0]?.failed ?? 0) + (d?.calendar[0]?.failed ?? 0) > 0;
  }
  async load() {
    if (this.loading()) return;
    this.loading.set(true);
    try {
      const [data, deletions] = await Promise.all([
        this.api.request<Operations>('/operations'),
        this.api.request<
          {
            id: string;
            provider: string;
            attempts: number;
            doneAt: string | null;
            lastError: string | null;
          }[]
        >('/operations/calendar-deletions'),
      ]);
      this.data.set(data);
      this.deletions.set(deletions);
      this.checkedAt.set(new Date());
      this.error.set('');
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.loading.set(false);
    }
  }
}
