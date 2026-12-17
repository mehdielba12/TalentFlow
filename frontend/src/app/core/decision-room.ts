import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from './api';
import { SessionStore } from './stores/session.store';
import { Application, Selector } from './models';
import { Icon } from './icon';
import { PassportContentView } from './passport-content';
import { PassportReference, PassportSnapshot, PassportSharing } from './passport-models';

interface Score {
  rating: number;
  evidence: string;
  source?: PassportReference | null;
}
interface Member {
  userId: string;
  name: string;
  active: boolean;
  submitted: boolean;
}
interface Review {
  userId: string;
  scores: Score[];
  summary: string;
  recommendation: string;
  version: number;
  submittedAt: string | null;
}
interface Room {
  criteria: string[];
  panel: Member[];
  reviews: Review[];
  version: number;
  revealed: boolean;
  conclusion: string | null;
  reason: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

@Component({
  selector: 'tf-decision-room',
  imports: [CommonModule, FormsModule, Icon, PassportContentView],
  templateUrl: './decision-room.html',
  styleUrl: '../../styles/decision-room.css',
})
export class DecisionRoom {
  readonly api = inject(ApiService);
  readonly session = inject(SessionStore);
  application = input.required<Application>();
  changed = output<void>();
  room = signal<Room | null>(null);
  loading = signal(true);
  saving = signal(false);
  error = signal('');
  success = signal('');
  options = signal<Selector[]>([]);
  passportSnapshots = signal<PassportSnapshot[]>([]);
  passportError = signal('');
  search = '';
  criteriaText = 'Compétences du poste\nRésolution de problèmes\nCollaboration';
  panel: string[] = [];
  scores: Score[] = [];
  summary = '';
  recommendation = '';
  conclusion = 'Hold';
  reason = '';
  confirmed = false;
  replacement = { previousUserId: '', userId: '', reason: '' };
  replacementConfirmed = false;
  readonly labels: Record<string, string> = {
    Advance: 'Poursuivre',
    Hold: 'Approfondir',
    Reject: 'Ne pas poursuivre',
  };
  readonly ratings = [
    'Non observé',
    'À développer',
    'Partiellement démontré',
    'Niveau attendu',
    'Fortement démontré',
  ];
  readonly mine = computed(() =>
    this.room()?.reviews.find((r) => r.userId === this.session.user()?.id),
  );
  readonly isMember = computed(
    () => !!this.room()?.panel.some((m) => m.userId === this.session.user()?.id),
  );
  readonly submitted = computed(() => this.room()?.panel.filter((m) => m.submitted).length || 0);
  readonly closed = computed(() =>
    ['Hired', 'Rejected', 'Withdrawn'].includes(this.application().status),
  );
  private generation = 0;
  constructor() {
    effect((onCleanup) => {
      onCleanup(() => ++this.generation);
      this.application().id;
      this.session.scope();
      this.room.set(null);
      this.scores = [];
      this.summary = this.recommendation = this.reason = '';
      this.panel = [];
      this.confirmed = false;
      this.replacement = { previousUserId: '', userId: '', reason: '' };
      this.replacementConfirmed = false;
      this.success.set('');
      this.options.set([]);
      this.passportSnapshots.set([]);
      this.passportError.set('');
      void this.load();
    });
  }
  get path() {
    return `/applications/${this.application().id}/decision`;
  }
  async load() {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      const room = await this.api.request<Room | null>(this.path);
      if (generation !== this.generation) return;
      this.room.set(room);
      const mine = this.mine();
      this.scores =
        room?.criteria.map((_, i) => ({ ...(mine?.scores[i] || { rating: 0, evidence: '' }) })) ||
        [];
      this.summary = mine?.summary || '';
      this.recommendation = mine?.recommendation || '';
      await this.loadPassportSources(room, generation);
      if (!room && this.session.canWrite()) await this.findMembers();
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  private async loadPassportSources(room: Room | null, generation: number) {
    this.passportError.set('');
    try {
      const path = `/applications/${this.application().id}/passport`;
      const shared = await this.api.request<PassportSharing>(path);
      const snapshots = shared?.latest ? [shared.latest] : [];
      const referenced = [
        ...new Set(
          (room?.reviews || []).flatMap((r) =>
            r.scores.map((s) => s.source?.snapshotId).filter((id): id is string => !!id),
          ),
        ),
      ];
      const older = await Promise.all(
        referenced
          .filter((id) => !snapshots.some((s) => s.id === id))
          .map((id) => this.api.request<PassportSnapshot>(path + '/' + id)),
      );
      if (generation === this.generation) this.passportSnapshots.set([...snapshots, ...older]);
    } catch (e) {
      if (generation === this.generation)
        this.passportError.set(
          'Les preuves du Passport sont indisponibles. Actualisez la salle avant d’en lier une.',
        );
    }
  }
  sourceKey(source?: PassportReference | null) {
    return source ? source.snapshotId + ':' + source.projectId : '';
  }
  linkSource(index: number, value: string) {
    const [snapshotId, projectId] = value.split(':');
    this.scores[index].source = value ? { snapshotId, projectId } : null;
  }
  sourceLabel(source?: PassportReference | null) {
    const snapshot = this.passportSnapshots().find((s) => s.id === source?.snapshotId);
    const project = snapshot?.content.projects.find((p) => p.id === source?.projectId);
    return project && snapshot
      ? `${project.title} · version partagée ${snapshot.revision}`
      : 'Référence datée du Passport';
  }
  sourceContent(source?: PassportReference | null) {
    const snapshot = this.passportSnapshots().find((s) => s.id === source?.snapshotId);
    const project = snapshot?.content.projects.find((p) => p.id === source?.projectId);
    return project ? { introduction: '', skills: [], projects: [project] } : null;
  }
  async findMembers() {
    const generation = this.generation;
    try {
      const result = await this.api.request<Selector[]>(
        '/selectors/interviewers?q=' + encodeURIComponent(this.search),
      );
      if (generation === this.generation)
        this.options.update((old) => [
          ...old.filter((o) => this.panel.includes(o.id) && !result.some((r) => r.id === o.id)),
          ...result,
        ]);
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    }
  }
  toggle(id: string, checked: boolean) {
    this.panel = checked ? [...this.panel, id] : this.panel.filter((p) => p !== id);
  }
  async setup() {
    await this.mutate(
      this.path,
      'PUT',
      {
        criteria: this.criteriaText
          .split('\n')
          .map((c) => c.trim())
          .filter(Boolean),
        panel: this.panel,
        version: 0,
      },
      'La commission est prête. Chacun peut préparer son avis.',
    );
  }
  async save(submit: boolean) {
    await this.mutate(
      this.path + '/review',
      'PUT',
      {
        scores: this.scores,
        summary: this.summary,
        recommendation: this.recommendation,
        version: this.mine()?.version || 1,
        submit,
      },
      submit ? 'Votre avis est remis et ne peut plus être modifié.' : 'Brouillon privé enregistré.',
    );
  }
  async conclude() {
    if (!this.confirmed) return;
    await this.mutate(
      this.path + '/conclude',
      'POST',
      { conclusion: this.conclusion, reason: this.reason, version: this.room()?.version },
      'Conclusion enregistrée dans l’historique interne.',
    );
  }
  async replace() {
    if (!this.replacementConfirmed) return;
    await this.mutate(
      this.path + '/panel',
      'POST',
      { ...this.replacement, version: this.room()?.version },
      'Évaluateur remplacé ; les avis déjà remis sont conservés.',
    );
    this.replacement = { previousUserId: '', userId: '', reason: '' };
    this.replacementConfirmed = false;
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
  name(id: string) {
    return this.room()?.panel.find((m) => m.userId === id)?.name || 'Évaluateur';
  }
  spread(index: number) {
    const ratings = (this.room()?.reviews || [])
      .map((r) => r.scores[index]?.rating || 0)
      .filter((r) => r > 0);
    return ratings.length
      ? { min: Math.min(...ratings), max: Math.max(...ratings), count: ratings.length }
      : null;
  }
}
