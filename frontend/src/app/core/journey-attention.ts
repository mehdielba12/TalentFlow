import { Component, effect, inject, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TalentFlowState } from './state';
import { Application, PageResult, Selector } from './models';
import { Icon } from './icon';
import { FormsModule } from '@angular/forms';

interface Attention {
  applicationId: string;
  name: string;
  jobTitle: string;
  nextStep: string;
  dueAt: string;
  kind: string;
  responsibleName: string | null;
}
@Component({
  selector: 'tf-journey-attention',
  imports: [CommonModule, FormsModule, Icon],
  templateUrl: './journey-attention.html',
  styleUrl: '../../styles/journey-attention.css',
})
export class JourneyAttention {
  readonly s = inject(TalentFlowState);
  data = signal<PageResult<Attention> | null>(null);
  loading = signal(false);
  error = signal('');
  page = signal(1);
  mine = false;
  urgent = true;
  responsible = '';
  recruiterQuery = '';
  recruiters = signal<Selector[]>([]);
  private recruiterRevision = 0;
  async findRecruiters() {
    const scope = this.s.sessionStore.scope(),
      revision = ++this.recruiterRevision;
    try {
      const rows = await this.s.request<Selector[]>(
        '/selectors/interviewers?q=' + encodeURIComponent(this.recruiterQuery),
      );
      if (scope === this.s.sessionStore.scope() && revision === this.recruiterRevision) {
        const selected = this.recruiters().find((r) => r.id === this.responsible);
        this.recruiters.set(
          selected && !rows.some((r) => r.id === selected.id) ? [selected, ...rows] : rows,
        );
      }
    } catch (e) {
      if (scope === this.s.sessionStore.scope() && revision === this.recruiterRevision)
        this.error.set((e as Error).message);
    }
  }
  private generation = 0;
  private scope = '';
  constructor() {
    effect(() => {
      const scope = this.s.sessionStore.scope();
      this.s.applicationsRevision();
      const selected = this.s.selected();
      if (scope !== this.scope) {
        ++this.generation;
        this.scope = scope;
        this.data.set(null);
        this.recruiters.set([]);
        this.responsible = '';
        this.recruiterQuery = '';
        this.page.set(1);
        this.loading.set(false);
      }
      if (!selected && this.s.isStaff()) untracked(() => void this.load(this.page()));
    });
  }
  async load(page: number) {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      const result = await this.s.request<PageResult<Attention>>(
        '/applications/journey/attention?page=' +
          page +
          '&mine=' +
          this.mine +
          '&urgent=' +
          this.urgent +
          (!this.mine && this.responsible
            ? '&responsible=' + encodeURIComponent(this.responsible)
            : ''),
      );
      if (generation === this.generation) {
        this.data.set(result);
        this.page.set(page);
      }
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  async open(item: Attention) {
    try {
      const application = await this.s.request<Application>('/applications/' + item.applicationId);
      await this.s.openApplication(application);
      if (this.s.selected()?.id === application.id) this.s.selectedView.set('journal');
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
}
