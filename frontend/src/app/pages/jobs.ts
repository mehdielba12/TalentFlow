import { Job } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ListToolbar } from '../core/list-toolbar';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
import { RouterLink } from '@angular/router';
@Component({
  selector: 'tf-jobs',
  imports: [...UI, CommonModule, FormsModule, ListToolbar, Icon, RouterLink],
  templateUrl: './jobs.html',
  styleUrls: ['../../styles/recruiter-workspace.css', '../../styles/jobs-workspace.css'],
})
export class JobsPage {
  readonly s = inject(TalentFlowState);
  items = signal<Job[]>([]);
  total = signal<number | null>(null);
  view = signal<'grid' | 'list'>('grid');
  editingTitle = '';
  title = '';
  createOffer() {
    this.s.editingJob = null;
    this.s.newJob = { title: '', location: '', description: '' };
    this.s.showJobForm = true;
    this.s.focusEditor('job-editor');
  }
  async saveTitle(job: Job) {
    if (!this.title.trim() || this.title.length > 150) return;
    await this.s.action(async () => {
      await this.s.jobsStore.save(
        { title: this.title.trim(), location: job.location, description: job.description },
        job,
      );
      this.editingTitle = '';
    }, 'Intitulé enregistré.');
  }
}
