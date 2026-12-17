import { Component, input, inject, signal, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TalentFlowState } from './state';
import { Application, History } from './models';
import { Icon } from './icon';
import { CandidateJourney } from './candidate-journey';

interface JournalEntry {
  id: string;
  kind: string;
  stage: string;
  body: string;
  format: string;
  interview_id: string | null;
  version: number;
  created_at: string;
  published_at: string | null;
}
interface Meeting {
  id: string;
  starts_at: string;
  ends_at: string;
  location: string;
  interviewer: string;
  cancelled: boolean;
}
@Component({
  selector: 'tf-candidate-journal',
  imports: [CommonModule, FormsModule, Icon, CandidateJourney],
  templateUrl: './candidate-journal.html',
  styleUrls: [
    '../../styles/candidate-journal-experience.css',
    '../../styles/candidate-journal-cards.css',
  ],
})
export class CandidateJournal {
  readonly s = inject(TalentFlowState);
  application = input.required<Application>();
  staff = input(false);
  history = input<History[]>([]);
  entries = signal<JournalEntry[]>([]);
  meetings = signal<Meeting[]>([]);
  loading = signal(false);
  error = signal('');
  saving = signal(false);
  draftId = '';
  draftVersion = 0;
  draft = { kind: 'Message', body: '', format: 'Video', interviewId: '' };
  approval = '';
  approved = false;
  readonly steps = ['Received', 'Shortlisted', 'Interview', 'Offered', 'Hired'];
  readonly titles: Record<string, string> = {
    Message: 'Message de l’équipe',
    Preparation: 'Préparer votre entretien',
    Feedback: 'Votre retour personnalisé',
  };
  readonly formats: Record<string, string> = {
    Video: 'Visioconférence',
    Phone: 'Téléphone',
    Onsite: 'Sur place',
  };
  private generation = 0;
  constructor() {
    effect(() => {
      this.application();
      this.staff();
      void this.load();
    });
  }
  get path() {
    return `${this.staff() ? '' : '/candidate'}/applications/${this.application().id}/journal`;
  }
  async load() {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      const result = await this.s.request<{ entries: JournalEntry[]; interviews: Meeting[] }>(
        this.path,
      );
      if (generation !== this.generation) return;
      this.entries.set(result.entries);
      this.meetings.set(result.interviews);
    } catch (e) {
      if (generation === this.generation)
        this.error.set(e instanceof Error ? e.message : 'Journal indisponible.');
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  reached(step: string) {
    return this.history().find((h) => h.new_status === step);
  }
  upcoming() {
    return this.meetings().filter((m) => !m.cancelled && Date.parse(m.ends_at) > Date.now());
  }
  meeting(entry: JournalEntry) {
    return this.meetings().find((m) => m.id === entry.interview_id);
  }
  edit(entry: JournalEntry) {
    this.draftId = entry.id;
    this.draftVersion = entry.version;
    this.draft = {
      kind: entry.kind,
      body: entry.body,
      format: entry.format || 'Video',
      interviewId: entry.interview_id || '',
    };
    this.approval = '';
    this.approved = false;
  }
  reset() {
    this.draftId = '';
    this.draftVersion = 0;
    this.draft = { kind: 'Message', body: '', format: 'Video', interviewId: '' };
  }
  async save() {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.s.request(
        this.path + (this.draftId ? '/' + this.draftId : ''),
        this.draftId ? 'PUT' : 'POST',
        {
          ...this.draft,
          body: this.draft.body.trim(),
          version: this.draftVersion,
          format: this.draft.kind === 'Preparation' ? this.draft.format : '',
          interviewId: this.draft.kind === 'Preparation' ? this.draft.interviewId || null : null,
        },
      );
      this.reset();
      await this.load();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Enregistrement impossible.');
    } finally {
      this.saving.set(false);
    }
  }
  async publish(entry: JournalEntry) {
    if (this.saving() || !this.approved || this.approval !== entry.id) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.s.request(`${this.path}/${entry.id}/publish`, 'POST', { version: entry.version });
      this.approval = '';
      this.approved = false;
      await this.load();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Publication impossible.');
    } finally {
      this.saving.set(false);
    }
  }
}
