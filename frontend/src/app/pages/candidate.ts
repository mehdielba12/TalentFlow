import { Application, DocumentRef, Interview } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { TalentFlowState } from '../core/state';
import { ListToolbar } from '../core/list-toolbar';
import { Icon } from '../core/icon';
import { TalentPassport } from '../core/talent-passport';
@Component({
  selector: 'tf-candidate',
  imports: [...UI, CommonModule, ListToolbar, Icon, TalentPassport],
  templateUrl: './candidate.html',
  styleUrls: ['../../styles/candidate-experience.css', '../../styles/candidate-documents.css'],
})
export class CandidatePage {
  pendingDelete = '';
  pendingWithdrawal = '';
  applications = signal<Application[]>([]);
  documents = signal<DocumentRef[]>([]);
  interviews = signal<Interview[]>([]);
  readonly s = inject(TalentFlowState);
  private readonly document = inject(DOCUMENT);
  total = signal<number | null>(null);
  interviewTotal = signal<number | null>(null);
  documentTotal = signal<number | null>(null);
  scrollToSection(event: Event, sectionId: string) {
    event.preventDefault();
    const reducedMotion =
      this.document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? true;
    this.document.getElementById(sectionId)?.scrollIntoView({
      behavior: reducedMotion ? 'instant' : 'smooth',
      block: 'start',
    });
  }
  interviewIsPast(interview: Interview) {
    return Date.parse(interview.ends_at) < Date.now();
  }
  initials() {
    return (this.s.session()?.name || 'Candidat')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toUpperCase();
  }
}
