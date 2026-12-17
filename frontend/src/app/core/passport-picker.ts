import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from './api';
import { SessionStore } from './stores/session.store';
import { PassportProfile, PassportSelection, PassportContent } from './passport-models';
import { PassportContentView } from './passport-content';

@Component({
  selector: 'tf-passport-picker',
  imports: [FormsModule, PassportContentView],
  templateUrl: './passport-picker.html',
  styleUrl: '../../styles/passport-picker.css',
})
export class PassportPicker {
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionStore);
  expectedRevision = input(0);
  disabled = input(false);
  selection = output<PassportSelection | null>();
  ready = output<boolean>();
  profile = signal<PassportProfile | null>(null);
  loading = signal(true);
  error = signal('');
  enabled = false;
  introduction = false;
  reviewed = false;
  skills: string[] = [];
  projects: string[] = [];
  private generation = 0;
  constructor() {
    effect((onCleanup) => {
      this.session.scope();
      this.expectedRevision();
      onCleanup(() => ++this.generation);
      this.profile.set(null);
      this.enabled = this.introduction = this.reviewed = false;
      this.skills = [];
      this.projects = [];
      untracked(() => void this.load());
    });
  }
  async load() {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    this.reviewed = false;
    this.emit();
    try {
      const profile = await this.api.request<PassportProfile>('/candidate/passport');
      if (generation !== this.generation) return;
      this.profile.set(profile);
      this.skills = this.skills.filter((s) => profile.content.skills.includes(s));
      this.projects = this.projects.filter((id) =>
        profile.content.projects.some((p) => p.id === id),
      );
      if (!profile.content.introduction) this.introduction = false;
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      if (generation === this.generation) {
        this.loading.set(false);
        this.emit();
      }
    }
  }
  toggleSkill(skill: string, checked: boolean) {
    this.skills = checked ? [...this.skills, skill] : this.skills.filter((s) => s !== skill);
    this.reviewed = false;
    this.emit();
  }
  toggleProject(id: string, checked: boolean) {
    this.projects = checked ? [...this.projects, id] : this.projects.filter((p) => p !== id);
    this.reviewed = false;
    this.emit();
  }
  changed() {
    this.reviewed = false;
    this.emit();
  }
  preview(): PassportContent {
    const content = this.profile()?.content;
    return {
      introduction: this.introduction ? content?.introduction || '' : '',
      skills: this.skills,
      projects: (content?.projects || [])
        .filter((p) => this.projects.includes(p.id))
        .map((p) => ({ ...p, skills: p.skills.filter((s) => this.skills.includes(s)) })),
    };
  }
  emit() {
    const profile = this.profile();
    const hasSelection = !!(
      (this.introduction && profile?.content.introduction) ||
      this.skills.length ||
      this.projects.length
    );
    const valid =
      !this.enabled ||
      !!(profile?.version && hasSelection && this.reviewed && !this.loading() && !this.error());
    this.selection.emit(
      this.enabled && valid && profile
        ? {
            version: profile.version,
            shareIntroduction: this.introduction,
            skills: [...this.skills],
            projectIds: [...this.projects],
            expectedRevision: this.expectedRevision(),
          }
        : null,
    );
    this.ready.emit(valid);
  }
}
