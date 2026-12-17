import {
  Component,
  Directive,
  computed,
  input,
  signal,
  inject,
  ElementRef,
  DestroyRef,
  afterNextRender,
  ViewEncapsulation,
} from '@angular/core';

export interface ChartDay {
  day: string;
  count: number;
}
export interface ChartBar {
  label: string;
  value: number;
  stage?: string;
  detail?: string;
}
export const STAGE_LABELS: Record<string, string> = {
  Received: 'Reçue',
  Shortlisted: 'Présélectionnée',
  Interview: 'Entretien',
  Offered: 'Proposition',
  Hired: 'Recrutée',
  Rejected: 'Refusée',
  Withdrawn: 'Retirée',
};
export function stageLabel(stage: string) {
  return STAGE_LABELS[stage] ?? stage;
}
export function stageColor(stage: string) {
  return Object.hasOwn(STAGE_LABELS, stage) && stage !== 'Withdrawn'
    ? `var(--stage-${stage.toLowerCase()})`
    : 'var(--muted)';
}
export function chartScale(values: number): number {
  if (!Number.isFinite(values) || values <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(values));
  return Math.ceil(values / power) * power;
}
/** UTC days; end is exclusive, matching ReportWhere. Missing bounds follow the observed range. */
export function fillDays(rows: ChartDay[], from = '', to = '', now = new Date()): ChartDay[] {
  const day = 86400000;
  const utc = (value: string) => Math.floor(Date.parse(value) / day) * day;
  const valid = rows.filter((r) => Number.isFinite(utc(r.day)));
  const today = Math.floor(now.getTime() / day) * day;
  const start = from
    ? utc(from)
    : to
      ? Math.min(utc(to) - day, ...valid.map((r) => utc(r.day)))
      : !from && !to
        ? today - 29 * day
        : today;
  const end = to ? utc(to) : Math.max(today + day, ...valid.map((r) => utc(r.day) + day));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const counts = new Map(valid.map((r) => [r.day.slice(0, 10), Math.max(0, r.count)]));
  return Array.from({ length: Math.ceil((end - start) / day) }, (_, i) => {
    const date = new Date(start + i * day).toISOString().slice(0, 10);
    return { day: date, count: counts.get(date) ?? 0 };
  });
}

@Directive()
class ChartState {
  title = input('Graphique');
  loading = input(false);
  error = input('');
}

@Component({
  selector: 'tf-chart-state',
  styleUrl: '../../styles/charts.css',
  encapsulation: ViewEncapsulation.None,
  template: `@if (loading()) {
      <div class="chart-skeleton" role="status">Chargement du graphique…</div>
    } @else if (error()) {
      <p class="chart-message" role="alert">{{ error() }}</p>
    } @else {
      <p class="chart-message">Aucune donnée pour cette période.</p>
    }`,
})
export class ChartStateView {
  loading = input(false);
  error = input('');
}

let nextChart = 0;
@Component({
  selector: 'tf-area-chart',
  styleUrl: '../../styles/charts.css',
  encapsulation: ViewEncapsulation.None,
  imports: [ChartStateView],
  template: `<figure class="tf-chart">
    <figcaption>{{ title() }}</figcaption>
    @if (loading() || error() || !data().length) {
      <tf-chart-state [loading]="loading()" [error]="error()" />
    } @else {
      <p class="chart-caption">
        {{ date(data()[0].day) }} — {{ date(data()[data().length - 1].day) }} · UTC
      </p>
      <div
        class="chart-interactive"
        tabindex="0"
        role="group"
        [attr.aria-label]="title() + '. Flèches gauche et droite pour parcourir les jours.'"
        (keydown)="key($event)"
        (focus)="active.set(0)"
        (blur)="active.set(null)"
        (pointerleave)="active.set(null)"
      >
        <svg
          [attr.viewBox]="'0 0 ' + chartWidth() + ' 230'"
          role="img"
          [attr.aria-label]="
            title() + ', ' + data().length + ' jours, ' + total() + ' candidatures'
          "
          (pointermove)="hover($event)"
        >
          <defs>
            <linearGradient [id]="gradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" class="chart-stop-start" />
              <stop offset="100%" class="chart-stop-end" />
            </linearGradient>
          </defs>
          @for (tick of [0, 0.5, 1]; track tick) {
            <line
              x1="38"
              [attr.x2]="chartWidth() - 16"
              [attr.y1]="190 - tick * 150"
              [attr.y2]="190 - tick * 150"
              class="chart-grid-line"
            />
            <text x="30" [attr.y]="194 - tick * 150" text-anchor="end">{{ scale() * tick }}</text>
          }
          <path [attr.d]="area()" [attr.fill]="'url(#' + gradient + ')'" class="chart-enter" />
          <polyline [attr.points]="points()" class="chart-line chart-enter" />
          <text x="38" y="220">{{ date(data()[0].day) }}</text>
          <text [attr.x]="chartWidth() - 16" y="220" text-anchor="end">
            {{ date(data()[data().length - 1].day) }}
          </text>
          @if (selected(); as p) {
            <line
              [attr.x1]="x(p.index)"
              [attr.x2]="x(p.index)"
              y1="24"
              y2="190"
              class="chart-crosshair"
            />
            <circle [attr.cx]="x(p.index)" [attr.cy]="y(p.count)" r="5" class="chart-dot" />
          }
        </svg>
        <div class="chart-tooltip" aria-live="polite">
          @if (selected(); as p) {
            {{ date(p.day) }} : <strong>{{ p.count }} candidatures</strong>
          } @else {
            Survolez la courbe ou utilisez les flèches du clavier.
          }
        </div>
      </div>
      <table class="sr-only">
        <caption>
          {{
            title()
          }}
        </caption>
        <thead>
          <tr>
            <th>Date UTC</th>
            <th>Candidatures</th>
          </tr>
        </thead>
        <tbody>
          @for (p of data(); track p.day) {
            <tr>
              <th>{{ p.day }}</th>
              <td>{{ p.count }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  </figure>`,
})
export class AreaChart extends ChartState {
  chartWidth = signal(360);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly destroy = inject(DestroyRef);
  constructor() {
    super();
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver((entries) => {
        this.chartWidth.set(Math.max(320, Math.round(entries[0].contentRect.width)));
      });
      observer.observe(this.host.nativeElement);
      this.destroy.onDestroy(() => observer.disconnect());
    });
  }
  data = input<ChartDay[]>([]);
  active = signal<number | null>(null);
  readonly gradient = `tf-area-${nextChart++}`;
  scale = computed(() => chartScale(Math.max(0, ...this.data().map((p) => p.count))));
  total = computed(() => this.data().reduce((sum, p) => sum + p.count, 0));
  selected = computed(() => {
    const index = this.active();
    return index !== null && this.data()[index] ? { ...this.data()[index], index } : null;
  });
  x(index: number) {
    return this.data().length === 1
      ? (this.chartWidth() + 22) / 2
      : 38 + (index * (this.chartWidth() - 54)) / (this.data().length - 1);
  }
  y(count: number) {
    return 190 - (count * 150) / this.scale();
  }
  points = computed(() =>
    this.data()
      .map((p, i) => `${this.x(i)},${this.y(p.count)}`)
      .join(' '),
  );
  area = computed(() =>
    this.data().length
      ? `M${this.x(0)},190 L${this.points()} L${this.x(this.data().length - 1)},190 Z`
      : '',
  );
  date(value: string) {
    return new Intl.DateTimeFormat('fr-FR', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(value));
  }
  hover(event: PointerEvent) {
    const svg = event.currentTarget as SVGSVGElement;
    const bounds = svg.getBoundingClientRect();
    const matrix = svg.getScreenCTM();
    const x = matrix
      ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()).x
      : ((event.clientX - bounds.left) / bounds.width) * this.chartWidth();
    this.active.set(
      Math.max(
        0,
        Math.min(
          this.data().length - 1,
          Math.round(((x - 38) / (this.chartWidth() - 54)) * (this.data().length - 1)),
        ),
      ),
    );
  }
  key(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    this.active.set(
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? this.data().length - 1
          : Math.max(
              0,
              Math.min(
                this.data().length - 1,
                (this.active() ?? 0) + (event.key === 'ArrowRight' ? 1 : -1),
              ),
            ),
    );
  }
}

@Component({
  selector: 'tf-donut-chart',
  styleUrl: '../../styles/charts.css',
  encapsulation: ViewEncapsulation.None,
  imports: [ChartStateView],
  template: `<figure class="tf-chart">
    <figcaption>{{ title() }}</figcaption>
    @if (loading() || error() || !total()) {
      <tf-chart-state [loading]="loading()" [error]="error()" />
    } @else {
      <div class="chart-donut-layout">
        <svg
          viewBox="0 0 220 220"
          role="img"
          [attr.aria-label]="title() + ', ' + total() + ' dossiers'"
        >
          @for (s of segments(); track s.status) {
            <circle
              cx="110"
              cy="110"
              r="78"
              fill="none"
              pathLength="100"
              [attr.stroke]="color(s.status)"
              [attr.stroke-dasharray]="s.share + ' ' + (100 - s.share)"
              [attr.stroke-dashoffset]="-s.offset"
              transform="rotate(-90 110 110)"
              [class.chart-dim]="active() !== null && active() !== s.status"
              class="chart-donut-segment"
            />
          }
          <text x="110" y="108" text-anchor="middle" class="chart-total">{{ total() }}</text>
          <text x="110" y="132" text-anchor="middle">dossiers</text>
        </svg>
        <div class="chart-legend">
          @for (s of segments(); track s.status) {
            <button
              type="button"
              [attr.aria-pressed]="active() === s.status"
              (click)="active.set(active() === s.status ? null : s.status)"
            >
              <span class="chart-swatch" [style.background]="color(s.status)"></span
              ><span>{{ label(s.status) }}</span
              ><strong>{{ s.count }}</strong
              ><small>{{ percent(s.share) }} %</small>
            </button>
          }
        </div>
      </div>
      <table class="sr-only">
        <caption>
          {{
            title()
          }}
        </caption>
        <thead>
          <tr>
            <th>Statut actuel</th>
            <th>Dossiers</th>
          </tr>
        </thead>
        <tbody>
          @for (s of data(); track s.status) {
            <tr>
              <th>{{ label(s.status) }}</th>
              <td>{{ s.count }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  </figure>`,
})
export class DonutChart extends ChartState {
  data = input<{ status: string; count: number }[]>([]);
  active = signal<string | null>(null);
  label = stageLabel;
  color = stageColor;
  percent(value: number) {
    return Math.round(value * 10) / 10;
  }
  total = computed(() => this.data().reduce((sum, s) => sum + Math.max(0, s.count), 0));
  segments = computed(() => {
    let offset = 0;
    return this.data()
      .filter((s) => s.count > 0)
      .map((s) => {
        const share = (s.count / this.total()) * 100;
        const result = { ...s, share, offset };
        offset += share;
        return result;
      });
  });
}

@Component({
  selector: 'tf-bar-list',
  styleUrl: '../../styles/charts.css',
  encapsulation: ViewEncapsulation.None,
  imports: [ChartStateView],
  template: `<figure class="tf-chart">
    <figcaption>{{ title() }}</figcaption>
    @if (loading() || error() || !data().length) {
      <tf-chart-state [loading]="loading()" [error]="error()" />
    } @else {
      <div role="img" [attr.aria-label]="description()" class="chart-bars">
        @for (b of data(); track $index) {
          <div class="chart-bar-row">
            <div class="chart-bar-heading">
              <span>{{ b.label }}</span
              ><strong>{{ b.value }} {{ unit() }}</strong>
            </div>
            <svg viewBox="0 0 500 14" aria-hidden="true">
              <rect width="500" height="14" rx="7" class="chart-track" />
              <rect
                [attr.width]="(b.value / scale()) * 500"
                height="14"
                rx="7"
                [attr.fill]="color(b.stage ?? '')"
                class="chart-enter"
              />
            </svg>
            @if (b.detail) {
              <small class="muted">{{ b.detail }}</small>
            }
          </div>
        }
      </div>
      <table class="sr-only">
        <caption>
          {{
            title()
          }}
        </caption>
        <thead>
          <tr>
            <th>Libellé</th>
            <th>Valeur {{ unit() }}</th>
            <th>Détail</th>
          </tr>
        </thead>
        <tbody>
          @for (b of data(); track $index) {
            <tr>
              <th>{{ b.label }}</th>
              <td>{{ b.value }}</td>
              <td>{{ b.detail }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  </figure>`,
})
export class BarList extends ChartState {
  data = input<ChartBar[]>([]);
  unit = input('');
  color(stage: string) {
    return stage ? stageColor(stage) : 'var(--primary)';
  }
  scale = computed(() => chartScale(Math.max(0, ...this.data().map((b) => b.value))));
  description = computed(
    () =>
      this.title() +
      ': ' +
      this.data()
        .map((b) => `${b.label}, ${b.value} ${this.unit()}`)
        .join('; '),
  );
}

@Component({
  selector: 'tf-funnel-chart',
  styleUrl: '../../styles/charts.css',
  encapsulation: ViewEncapsulation.None,
  imports: [ChartStateView],
  template: `<figure class="tf-chart">
    <figcaption>{{ title() }}</figcaption>
    @if (loading() || error() || !maximum()) {
      <tf-chart-state [loading]="loading()" [error]="error()" />
    } @else {
      <p class="chart-caption">Étapes atteintes · conversion depuis l’étape précédente</p>
      <div class="chart-funnel" role="img" [attr.aria-label]="description()">
        @for (s of data(); track s.stage; let i = $index) {
          <div class="chart-funnel-row">
            <span>{{ label(s.stage) }}</span>
            <div class="chart-funnel-volume">
              <svg viewBox="0 0 250 36" preserveAspectRatio="none" aria-hidden="true">
                <rect
                  [attr.x]="(250 - width(s.entered)) / 2"
                  y="0"
                  [attr.width]="width(s.entered)"
                  height="36"
                  rx="4"
                  [attr.fill]="color(s.stage)"
                  class="chart-enter"
                /></svg
              ><strong>{{ s.entered }}</strong>
            </div>
            <span class="chart-conversion">
              @if (i > 0) {
                {{ s.conversion }} %<small>{{ loss(s.conversion) }} % perte</small>
              } @else {
                <small>Départ</small>
              }
            </span>
          </div>
        }
      </div>
      <table class="sr-only">
        <caption>
          {{
            title()
          }}
        </caption>
        <thead>
          <tr>
            <th>Étape atteinte</th>
            <th>Dossiers</th>
            <th>Conversion %</th>
            <th>Perte %</th>
          </tr>
        </thead>
        <tbody>
          @for (s of data(); track s.stage; let i = $index) {
            <tr>
              <th>{{ label(s.stage) }}</th>
              <td>{{ s.entered }}</td>
              <td>{{ s.conversion }}</td>
              <td>{{ i ? loss(s.conversion) : '—' }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  </figure>`,
})
export class FunnelChart extends ChartState {
  data = input<{ stage: string; entered: number; conversion: number }[]>([]);
  label = stageLabel;
  color = stageColor;
  maximum = computed(() => Math.max(0, ...this.data().map((s) => s.entered)));
  width(value: number) {
    return this.maximum() ? (value / this.maximum()) * 250 : 0;
  }
  loss(conversion: number) {
    return Math.max(0, Math.round((100 - conversion) * 10) / 10);
  }
  description = computed(
    () =>
      this.title() +
      ': ' +
      this.data()
        .map((s) => `${this.label(s.stage)}, ${s.entered} dossiers, ${s.conversion} % conversion`)
        .join('; '),
  );
}

export const CHARTS = [AreaChart, DonutChart, BarList, FunnelChart];
