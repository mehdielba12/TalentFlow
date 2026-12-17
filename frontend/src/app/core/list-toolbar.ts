import {
  Component,
  Input,
  Output,
  EventEmitter,
  inject,
  OnChanges,
  signal,
  SimpleChanges,
} from '@angular/core';
import {
  ActivatedRoute,
  NavigationStart,
  NavigationEnd,
  NavigationCancel,
  NavigationError,
  Router,
} from '@angular/router';
import { Subject, debounceTime, filter, merge, switchMap, takeUntil, timer } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TfSkeleton } from '../ui/components';
import { UiStore } from './stores/ui.store';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TalentFlowState } from './state';
import { ApiService } from './api';
import { Job, PageResult, Selector } from './models';
@Component({
  selector: 'tf-list-toolbar',
  imports: [CommonModule, FormsModule, TfSkeleton],
  template: `<div class="filters">
      <label
        >Rechercher {{ caption
        }}<input
          [(ngModel)]="query"
          (ngModelChange)="searchChanges.next()"
          (keyup.enter)="search()"
          placeholder="Nom, email ou poste…"
      /></label>
      @if (!source.startsWith('/public/')) {
        <label
          >État ou rôle<select [(ngModel)]="state" (ngModelChange)="search()">
            <option value="">Tous</option>
            @for (option of options; track option) {
              <option [value]="option">{{ s.label(option) }}</option>
            }
          </select></label
        >
      }
      @if (kind === 'applications' && !source.startsWith('/candidate/')) {
        <label
          >Rechercher un poste<input (input)="jobSearch.next($any($event.target).value)"
        /></label>
        <label
          >Poste<select [(ngModel)]="job" (ngModelChange)="search()">
            <option value="">Tous les postes</option>
            @for (j of jobs(); track j.id) {
              <option [value]="j.id">{{ j.label }}</option>
            }
          </select></label
        >
      }
      <label
        >Trier<select [(ngModel)]="sort" (ngModelChange)="search()">
          @if (kind !== 'users') {
            <option value="newest">Plus récents</option>
            <option value="oldest">Plus anciens</option>
          } @else {
            <option value="email">Email</option>
          }
          <option value="name">Nom</option>
        </select></label
      >
      @if (kind !== 'users') {
        <details class="filter-advanced">
          <summary>Filtrer par période</summary>
          <div class="form-grid">
            <label>Du<input type="date" [(ngModel)]="from" (ngModelChange)="search()" /></label
            ><label>Au<input type="date" [(ngModel)]="to" (ngModelChange)="search()" /></label>
          </div>
        </details>
      }
      <button class="secondary" (click)="search()" [disabled]="loading()">Rechercher</button>
      @if (query || state || job || from || to) {
        <button class="text-button" (click)="reset()" [disabled]="loading()">
          Réinitialiser les filtres
        </button>
      }
    </div>
    @if (loading()) {
      <tf-skeleton class="loading" layout="list" aria-label="Chargement des résultats" />
    }
    <div class="actions pagination">
      <button class="secondary" (click)="turn(-1)" [disabled]="page <= 1 || loading()">
        ← Précédent</button
      ><span aria-live="polite">{{
        loading()
          ? 'Chargement des résultats…'
          : 'Page ' + page + ' / ' + pages + ' · ' + total + ' résultats'
      }}</span
      ><button class="secondary" (click)="turn(1)" [disabled]="page >= pages || loading()">
        Suivant →
      </button>
    </div>`,
})
export class ListToolbar<T> implements OnChanges {
  readonly s = inject(TalentFlowState);
  readonly ui = inject(UiStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly searchChanges = new Subject<void>();
  private readonly explicitSearch = new Subject<void>();
  readonly jobSearch = new Subject<string>();
  private started = false;
  private leaving = false;
  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) {
        const segments = this.route.snapshot?.pathFromRoot?.flatMap((r) =>
          r.url.map((s) => s.path),
        );
        const path = segments?.length ? '/' + segments.join('/') : window.location.pathname;
        this.leaving = event.url.split(/[?#]/)[0] !== path;
        if (this.leaving) {
          ++this.revision;
          this.loading.set(false);
        }
      } else if (
        event instanceof NavigationEnd ||
        event instanceof NavigationCancel ||
        event instanceof NavigationError
      )
        this.leaving = false;
    });
    this.jobSearch.pipe(debounceTime(300), takeUntilDestroyed()).subscribe((q) => {
      void this.api
        .request<Selector[]>('/selectors/jobs?q=' + encodeURIComponent(q))
        .then((jobs) => this.jobs.set(jobs))
        .catch((e) => this.error.set(e.message));
    });
    // A pending keystroke must not navigate back to this route after the user leaves it.
    this.searchChanges
      .pipe(
        switchMap(() =>
          timer(300).pipe(
            takeUntil(
              merge(
                this.explicitSearch,
                this.router.events.pipe(filter((event) => event instanceof NavigationStart)),
              ),
            ),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.search());
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((p) => {
      if (!this.started) return;
      const changed =
        this.query !== (p.get(this.prefix + 'q') || '') ||
        this.state !== (p.get(this.prefix + 'state') || '') ||
        this.page !== Math.max(1, Number(p.get(this.prefix + 'page')) || 1);
      this.query = p.get(this.prefix + 'q') || '';
      this.state = p.get(this.prefix + 'state') || '';
      this.sort = p.get(this.prefix + 'sort') || 'newest';
      this.job = p.get(this.prefix + 'job') || '';
      this.from = p.get(this.prefix + 'from') || '';
      this.to = p.get(this.prefix + 'to') || '';
      this.page = Math.max(1, Number(p.get(this.prefix + 'page')) || 1);
      if (changed && this.started) void this.load();
    });
  }
  @Input() kind = 'jobs';
  @Input() caption = '';
  @Input() source = '';
  @Input() prefix = '';
  @Input() location = '';
  @Input() refreshKey: unknown;
  @Input() model: T[] = [];
  @Output() rows = new EventEmitter<T[]>();
  @Output() totalChange = new EventEmitter<number>();
  readonly api = inject(ApiService);
  jobs = signal<Selector[]>([]);
  job = '';
  query = '';
  state = '';
  sort = 'newest';
  from = '';
  to = '';
  page = 1;
  total = 0;
  pages = 1;
  loading = signal(false);
  error = signal('');
  private revision = 0;
  get options() {
    return this.kind === 'applications'
      ? ['Received', 'Shortlisted', 'Interview', 'Offered', 'Hired', 'Rejected', 'Withdrawn']
      : this.kind === 'jobs'
        ? ['Draft', 'Published', 'Closed']
        : this.kind === 'documents'
          ? ['CV', 'Attachment']
          : this.kind === 'interviews'
            ? ['Pending', 'Positive', 'Negative', 'Neutral', 'Cancelled']
            : ['Manager', 'Recruiter', 'Viewer'];
  }
  ngOnChanges(changes: SimpleChanges) {
    if (this.leaving) return;
    // `model` supplies generic type inference; accepting emitted rows is not a reload.
    if (this.started && Object.keys(changes).every((key) => key === 'model')) return;
    if (!this.started) {
      const p = this.route.snapshot.queryParamMap;
      this.query = p.get(this.prefix + 'q') || '';
      this.state = p.get(this.prefix + 'state') || '';
      this.sort = p.get(this.prefix + 'sort') || 'newest';
      this.job = p.get(this.prefix + 'job') || '';
      this.from = p.get(this.prefix + 'from') || '';
      this.to = p.get(this.prefix + 'to') || '';
      this.page = Math.max(1, Number(p.get(this.prefix + 'page')) || 1);
    }
    this.started = true;
    if (this.kind === 'users' && this.sort === 'newest') this.sort = 'name';
    void this.load();
    if (
      this.kind === 'applications' &&
      !this.source.startsWith('/candidate/') &&
      !this.jobs().length
    )
      void this.api
        .request<Selector[]>('/selectors/jobs')
        .then((j) => this.jobs.set(j))
        .catch((e) => this.error.set(e.message));
  }
  search() {
    this.explicitSearch.next();
    this.page = 1;
    void this.load();
  }
  reset() {
    this.query = '';
    this.state = '';
    this.job = '';
    this.from = '';
    this.to = '';
    this.search();
  }
  turn(delta: number) {
    this.page = Math.max(1, Math.min(this.pages, this.page + delta));
    void this.load();
  }
  async load() {
    if (this.leaving) return;
    const revision = ++this.revision;
    this.loading.set(true);
    this.error.set('');
    this.ui.error.set('');
    this.ui.recovery.set(null);
    try {
      const values = {
        page: this.page,
        q: this.query || null,
        state: this.state || null,
        sort: this.sort,
        job: this.job || null,
        from: this.from || null,
        to: this.to || null,
        location: this.location || null,
      };
      void this.router.navigate([], {
        relativeTo: this.route,
        replaceUrl: true,
        queryParamsHandling: 'merge',
        queryParams: Object.fromEntries(
          Object.entries(values).map(([key, value]) => [this.prefix + key, value]),
        ),
      });
      const params = new URLSearchParams({
        page: String(this.page),
        q: this.query,
        state: this.state,
        sort: this.sort,
      });
      if (this.job) params.set('job', this.job);
      if (this.location) params.set('location', this.location);
      if (this.from) params.set('from', new Date(this.from).toISOString());
      if (this.to) params.set('to', new Date(Date.parse(this.to) + 86400000).toISOString());
      const result = await this.api.request<PageResult<T>>(
        `${this.source || '/lists/' + this.kind}?${params}`,
      );
      if (revision !== this.revision) return;
      this.total = result.total;
      this.pages = Math.max(1, Math.ceil(this.total / 10));
      this.rows.emit(result.items);
      this.totalChange.emit(result.total);
      if (this.kind === 'applications' && !this.source) this.s.applicationTotal.set(result.total);
    } catch (e) {
      if (revision === this.revision) {
        this.error.set(e instanceof Error ? e.message : 'Erreur de chargement.');
        this.ui.error.set(this.error());
        this.ui.recoveryLabel.set('Réessayer');
        this.ui.recovery.set(() => {
          void this.load();
        });
      }
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }
}
