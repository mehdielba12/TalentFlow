import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from './api';
import { SessionStore } from './stores/session.store';
import { Application, Selector } from './models';
import { JourneyAutomation } from './journey-automation';
import { Icon } from './icon';

interface JourneyPlan {
  nextStep: string;
  details: string;
  actionOwner: string;
  dueAt: string;
  publishedAt: string;
  completedAt: string | null;
  version: number;
  responsibleUserId?: string | null;
}
interface JourneyView {
  plan: JourneyPlan | null;
  status: string;
}

@Component({
  selector: 'tf-candidate-journey',
  imports: [CommonModule, FormsModule, Icon, JourneyAutomation],
  templateUrl: './candidate-journey.html',
  styleUrl: '../../styles/candidate-journey.css',
})
export class CandidateJourney {
  readonly api = inject(ApiService);
  readonly session = inject(SessionStore);
  application = input.required<Application>();
  staff = input(false);
  changed = output<void>();
  view = signal<JourneyView | null>(null);
  loading = signal(true);
  saving = signal(false);
  editing = signal(false);
  error = signal('');
  success = signal('');
  reviewed = false;
  draft = { nextStep: '', details: '', actionOwner: 'Team', dueAt: '', responsibleUserId: '' };
  members = signal<Selector[]>([]);
  memberQuery = '';
  private memberRevision = 0;
  hasCurrentMember() {
    return this.members().some((member) => member.id === this.draft.responsibleUserId);
  }
  async findMembers() {
    const generation = this.generation,
      revision = ++this.memberRevision;
    try {
      const rows = await this.api.request<Selector[]>(
        '/selectors/interviewers?q=' + encodeURIComponent(this.memberQuery),
      );
      if (generation === this.generation && revision === this.memberRevision)
        this.members.set(rows);
    } catch (e) {
      if (generation === this.generation && revision === this.memberRevision)
        this.error.set((e as Error).message);
    }
  }
  readonly closed = computed(() =>
    ['Hired', 'Rejected', 'Withdrawn'].includes(this.view()?.status || this.application().status),
  );
  private generation = 0;
  constructor() {
    effect((onCleanup) => {
      onCleanup(() => ++this.generation);
      this.application().id;
      this.staff();
      this.session.scope();
      this.view.set(null);
      this.members.set([]);
      this.editing.set(false);
      this.success.set('');
      void this.load();
    });
  }
  get path() {
    return `${this.staff() ? '' : '/candidate'}/applications/${this.application().id}/journey`;
  }
  async load() {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      const result = await this.api.request<JourneyView>(this.path);
      if (generation !== this.generation) return;
      this.view.set(result);
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  edit() {
    const plan = this.view()?.plan;
    const date = plan ? new Date(plan.dueAt) : null;
    const local = date
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : '';
    this.draft = {
      nextStep: plan?.nextStep || '',
      details: plan?.details || '',
      actionOwner: plan?.actionOwner || 'Team',
      dueAt: local,
      responsibleUserId: plan?.responsibleUserId || this.session.user()?.id || '',
    };
    this.reviewed = false;
    this.editing.set(true);
    this.success.set('');
    void this.findMembers();
  }
  overdue() {
    const plan = this.view()?.plan;
    return !!plan && !plan.completedAt && !this.closed() && Date.parse(plan.dueAt) < Date.now();
  }
  async publish() {
    if (!this.reviewed) return;
    const due = new Date(this.draft.dueAt);
    if (Number.isNaN(due.getTime()) || due.getTime() <= Date.now()) {
      this.error.set('Choisissez une échéance future.');
      return;
    }
    await this.mutate(
      this.path,
      'PUT',
      { ...this.draft, dueAt: due.toISOString(), version: this.view()?.plan?.version || 0 },
      'Prochaine étape partagée avec le candidat.',
    );
  }
  async complete() {
    await this.mutate(
      this.path + '/complete',
      'POST',
      { version: this.view()?.plan?.version },
      'L’équipe sait maintenant que vous avez terminé cette étape.',
    );
  }
  private async mutate(path: string, method: string, body: unknown, message: string) {
    if (this.saving()) return;
    const generation = this.generation;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    try {
      await this.api.request(path, method, body);
      if (generation !== this.generation) return;
      this.editing.set(false);
      const application = this.application().id,
        scope = this.session.scope(),
        nextGeneration = this.generation + 1;
      await this.load();
      if (
        nextGeneration === this.generation &&
        application === this.application().id &&
        scope === this.session.scope()
      ) {
        this.success.set(message);
        this.changed.emit();
      }
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
}
