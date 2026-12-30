import { UI } from '../ui/components';
import { CHARTS, fillDays, stageLabel } from '../ui/charts';
import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TalentFlowState } from '../core/state';
import { Report, Selector } from '../core/models';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Icon } from '../core/icon';
@Component({
  selector: 'tf-reports',
  imports: [...UI, ...CHARTS, CommonModule, FormsModule, Icon],
  styleUrl: '../../styles/workspace-insights.css',
  template: `<header class="page-heading">
      <div>
        <span class="eyebrow">MESUREZ VOTRE RECRUTEMENT</span>
        <h1>Rapports</h1>
        <p class="muted">Comprenez votre parcours de recrutement et partagez vos résultats.</p>
      </div>
      @if (report()) {
        <div class="actions report-export-actions">
          <a
            class="secondary download-link"
            [href]="'/api/reports/csv?' + appliedParams()"
            (click)="$event.preventDefault(); !loading() && exportCsv()"
            ><tf-icon name="file" />Exporter CSV</a
          ><a class="primary download-link" [href]="'/api/reports/pdf?' + appliedParams()"
            ><tf-icon name="external" />Exporter PDF</a
          >
        </div>
      }
    </header>
    <section class="report-control-panel">
      <div class="report-control-heading">
        <div>
          <span class="eyebrow">PÉRIMÈTRE D’ANALYSE</span>
          <h2>Choisissez votre cohorte</h2>
        </div>
        <div class="report-presets" aria-label="Périodes rapides">
          @for (days of [7, 30, 90]; track days) {
            <button type="button" [disabled]="loading()" (click)="setPeriod(days)">
              {{ days }} jours
            </button>
          }
          <button type="button" [disabled]="loading()" (click)="resetPeriod()">Tout</button>
        </div>
      </div>
      <div class="filters report-filters">
        <label>Du<input type="date" [(ngModel)]="from" /></label
        ><label>Au<input type="date" [(ngModel)]="to" /></label
        ><label
          >Rechercher un poste<input
            [(ngModel)]="jobQuery"
            (ngModelChange)="searchJobs()"
            maxlength="100" /></label
        ><label
          >Poste<select [(ngModel)]="job">
            <option value="">Tous les postes</option>
            @for (j of jobs(); track j.id) {
              <option [value]="j.id">{{ j.label }}</option>
            }
          </select></label
        ><button class="secondary" (click)="load()" [disabled]="loading()">Appliquer</button>
      </div>
      <p class="report-scope">
        <tf-icon name="filter" /> {{ scopeLabel() }} <span>Dates de dépôt · UTC</span>
      </p>
    </section>
    @if (loading()) {
      <p class="loading" role="status">Préparation de vos rapports…</p>
    }
    @if (report(); as r) {
      <div class="stats reports-stats report-metrics">
        <article>
          <span>Candidatures</span><strong>{{ r.summary.total }}</strong>
        </article>
        <article>
          <span>Recrutements</span><strong>{{ r.summary.hired }}</strong>
        </article>
        <article>
          <span>Taux de recrutement</span
          ><strong
            >{{
              r.summary.total ? ((100 * r.summary.hired) / r.summary.total | number: '1.0-1') : '0'
            }}<small class="metric-unit">%</small></strong
          ><small>Dossiers au statut Recrutée</small>
        </article>
        <article>
          <span>Durée moyenne</span><strong>{{ r.summary.average_days | number: '1.0-1' }}</strong
          ><small>Jours entre dépôt et recrutement</small>
        </article>
      </div>
    }
    <div class="charts-grid reports-grid">
      <section class="panel report-trend-panel">
        <div class="report-section-label">
          <span>01 / ACTIVITÉ</span><span>Évolution des dépôts</span>
        </div>
        <tf-area-chart
          title="Tendance des candidatures"
          [data]="trend()"
          [loading]="loading()"
          [error]="chartError()"
        />
      </section>
      <section class="panel">
        <div class="report-section-label">
          <span>02 / CONVERSION</span><span>Étapes atteintes</span>
        </div>
        <tf-funnel-chart
          title="Conversion du pipeline"
          [data]="report()?.funnel ?? []"
          [loading]="loading()"
          [error]="chartError()"
        />
      </section>
      <section class="panel">
        <div class="report-section-label">
          <span>03 / RÉPARTITION</span><span>Statuts actuels</span>
        </div>
        <tf-donut-chart
          title="Statuts actuels"
          [data]="report()?.statuses ?? []"
          [loading]="loading()"
          [error]="chartError()"
        />
        <p class="chart-caption">
          Dossiers déposés sur la période sélectionnée, répartis selon leur statut actuel.
        </p>
      </section>
      <section class="panel">
        <div class="report-section-label">
          <span>04 / OPPORTUNITÉS</span><span>Six premiers postes</span>
        </div>
        <tf-bar-list
          title="Top postes"
          [data]="jobBars()"
          [loading]="loading()"
          [error]="chartError()"
          unit="dossiers"
        />
      </section>
      <section class="panel">
        <div class="report-section-label">
          <span>05 / DÉLAIS</span><span>Passages terminés</span>
        </div>
        <tf-bar-list
          title="Temps moyen par étape"
          [data]="stageBars()"
          [loading]="loading()"
          [error]="chartError()"
          unit="j"
        />
        <p class="chart-caption">
          Passages terminés uniquement, parmi les dossiers déposés sur la période sélectionnée.
        </p>
      </section>
    </div>
    @if (report(); as r) {
      <details class="panel chart-data-details">
        <summary>Voir les données</summary>
        <h2>Conversion du pipeline</h2>
        <p class="muted">
          Nombre de dossiers ayant atteint chaque étape. Conversion par rapport à l’étape
          précédente.
        </p>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Étape</th>
                <th>Dossiers</th>
                <th>Conversion</th>
              </tr>
            </thead>
            <tbody>
              @for (f of r.funnel; track f.stage) {
                <tr>
                  <td>{{ s.label(f.stage) }}</td>
                  <td>
                    <div class="report-count">
                      <strong>{{ f.entered }}</strong>
                      <div class="pipeline-track">
                        <span
                          [style.width.%]="
                            r.summary.total ? (f.entered / r.summary.total) * 100 : 0
                          "
                        ></span>
                      </div>
                    </div>
                  </td>
                  <td>{{ f.conversion }} %</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </details>
    }
    <aside class="report-reading-note">
      <tf-icon name="info" />
      <div>
        <strong>Lire les résultats dans leur contexte</strong>
        <p>
          Les filtres sélectionnent les dossiers selon leur date de dépôt. Le pipeline décrit les
          étapes atteintes ; les statuts décrivent la situation actuelle. Les durées excluent les
          étapes encore ouvertes.
        </p>
      </div>
    </aside>`,
})
export class ReportsPage {
  readonly s = inject(TalentFlowState);
  private readonly http = inject(HttpClient);
  report = signal<Report | null>(null);
  jobs = signal<Selector[]>([]);
  loading = signal(false);
  appliedParams = signal('');
  scopeLabel = computed(() => {
    const params = new URLSearchParams(this.appliedParams());
    const from = params.get('from'),
      to = params.get('to');
    const date = (value: string) =>
      new Intl.DateTimeFormat('fr-FR', {
        timeZone: 'UTC',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(new Date(value));
    const period =
      from || to
        ? `${from ? 'Depuis le ' + date(from) : 'Tous les dépôts'}${to ? ' · jusqu’au ' + date(new Date(Date.parse(to) - 86400000).toISOString()) : ''}`
        : 'Tous les dépôts · tendance sur les 30 derniers jours';
    const job = this.jobs().find((item) => item.id === params.get('job'));
    return period + (job ? ' · ' + job.label : ' · tous les postes');
  });
  chartError = signal('');
  trend = computed(() => {
    const params = new URLSearchParams(this.appliedParams());
    return fillDays(this.report()?.trend ?? [], params.get('from') ?? '', params.get('to') ?? '');
  });
  jobBars = computed(() =>
    (this.report()?.jobs ?? []).map((j) => ({
      label: j.title,
      value: j.applications,
      detail: `${j.hired} recrutement(s)`,
    })),
  );
  stageBars = computed(() =>
    (this.report()?.stageDays ?? []).map((s) => ({
      label: stageLabel(s.stage),
      value: s.days,
      stage: s.stage,
    })),
  );

  private revision = 0;
  from = '';
  to = '';
  job = '';
  jobQuery = '';
  private jobsRevision = 0;
  async searchJobs() {
    const revision = ++this.jobsRevision;
    const selected = this.jobs().find((item) => item.id === this.job);
    try {
      const jobs = await this.s.request<Selector[]>(
        '/selectors/jobs?q=' + encodeURIComponent(this.jobQuery),
      );
      if (revision !== this.jobsRevision) return;
      this.jobs.set(
        selected && !jobs.some((item) => item.id === selected.id) ? [selected, ...jobs] : jobs,
      );
    } catch (e) {
      if (revision === this.jobsRevision) this.s.error.set((e as Error).message);
    }
  }
  setPeriod(days: number) {
    const today = new Date();
    this.to = today.toISOString().slice(0, 10);
    this.from = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - days + 1),
    )
      .toISOString()
      .slice(0, 10);
    void this.load();
  }
  resetPeriod() {
    this.from = '';
    this.to = '';
    this.job = '';
    void this.load();
  }
  constructor() {
    void this.searchJobs();
    void this.load();
  }
  params() {
    const p = new URLSearchParams();
    if (this.from) p.set('from', new Date(this.from).toISOString());
    if (this.to) p.set('to', new Date(Date.parse(this.to) + 86400000).toISOString());
    if (this.job) p.set('job', this.job);
    return p.toString();
  }
  async exportCsv() {
    await this.s.action(async () => {
      const response = await firstValueFrom(
        this.http.get('/api/reports/csv?' + this.appliedParams(), {
          observe: 'response',
          responseType: 'blob',
        }),
      );
      if (!response.body) return;
      const url = URL.createObjectURL(response.body),
        link = document.createElement('a');
      link.href = url;
      link.download = 'candidatures.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.s.success.set(
        response.headers.get('X-Export-Truncated') === 'true'
          ? `Export limité à ${response.headers.get('X-Export-Limit')} dossiers sur ${response.headers.get('X-Export-Total')}. Filtrez la période pour exporter la suite.`
          : 'Export CSV téléchargé.',
      );
    });
  }
  async load() {
    const revision = ++this.revision;
    this.loading.set(true);
    this.s.error.set('');
    this.chartError.set('');
    try {
      const params = this.params();
      const report = await this.s.request<Report>('/reports?' + params);
      if (revision !== this.revision) return;
      this.report.set(report);
      this.appliedParams.set(params);
    } catch (e) {
      if (revision === this.revision) {
        this.s.error.set((e as Error).message);
        this.chartError.set('Rapport indisponible. Cliquez sur Appliquer pour réessayer.');
      }
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }
}
