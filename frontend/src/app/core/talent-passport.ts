import { Component, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from './api';
import { SessionStore } from './stores/session.store';
import {
  PassportContent,
  PassportProfile,
  PassportProject,
  emptyPassport,
} from './passport-models';
import { PassportContentView } from './passport-content';
import { Icon } from './icon';

@Component({
  selector: 'tf-talent-passport',
  imports: [CommonModule, FormsModule, PassportContentView, Icon],
  templateUrl: './talent-passport.html',
  styleUrl: '../../styles/talent-passport.css',
})
export class TalentPassport {
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionStore);
  profile = signal<PassportProfile | null>(null);
  loading = signal(true);
  saving = signal(false);
  editing = signal(false);
  error = signal('');
  success = signal('');
  draft: PassportContent = emptyPassport();
  skillsText = '';
  private generation = 0;
  constructor() {
    effect((onCleanup) => {
      this.session.scope();
      onCleanup(() => ++this.generation);
      this.profile.set(null);
      this.editing.set(false);
      this.draft = emptyPassport();
      this.skillsText = '';
      this.success.set('');
      void this.load();
    });
  }
  async load() {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      const profile = await this.api.request<PassportProfile>('/candidate/passport');
      if (generation === this.generation) this.profile.set(profile);
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  edit() {
    this.draft = structuredClone(this.profile()?.content || emptyPassport());
    this.skillsText = this.draft.skills.join('\n');
    this.editing.set(true);
    this.success.set('');
  }
  reloadStored() {
    this.editing.set(false);
    this.draft = emptyPassport();
    this.skillsText = '';
    void this.load();
  }
  skills() {
    return this.skillsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  addProject() {
    if (this.draft.projects.length >= 12) return;
    this.draft.projects.push({
      id: crypto.randomUUID(),
      title: '',
      context: '',
      contribution: '',
      result: '',
      skills: [],
      links: [],
    });
  }
  toggleSkill(project: PassportProject, skill: string, checked: boolean) {
    project.skills = checked
      ? [...project.skills, skill]
      : project.skills.filter((s) => s !== skill);
  }
  async save() {
    if (this.saving()) return;
    const generation = this.generation;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    try {
      const skills = this.skills();
      const content = {
        ...this.draft,
        skills,
        projects: this.draft.projects.map((p) => ({
          ...p,
          skills: p.skills.filter((s) => skills.includes(s)),
        })),
      };
      const result = await this.api.request<PassportProfile>('/candidate/passport', 'PUT', {
        content,
        version: this.profile()?.version || 0,
      });
      if (generation !== this.generation) return;
      this.profile.set(result);
      this.editing.set(false);
      this.success.set(
        'Passport privé enregistré. Les versions déjà partagées avec vos candidatures restent identiques.',
      );
    } catch (e) {
      if (generation === this.generation) this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
}
