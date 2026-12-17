import { Icon } from '../core/icon';
import { Scene } from '../ui/scene';
import { Job } from '../core/models';
import { UI } from '../ui/components';
import { Component, HostListener, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TalentFlowState } from '../core/state';
import { ListToolbar } from '../core/list-toolbar';
@Component({
  selector: 'tf-careers',
  imports: [...UI, Icon, CommonModule, FormsModule, ListToolbar, Scene],
  templateUrl: './careers.html',
  styleUrls: [
    '../../styles/public-opportunities-base.css',
    '../../styles/public-opportunities.css',
    '../../styles/public-depth.css',
  ],
})
export class CareersPage {
  jobs = signal<Job[]>([]);
  readonly s = inject(TalentFlowState);
  location = signal('');
  total = signal(0);
  preview = signal<Job | null>(null);
  private previous: HTMLElement | null = null;
  openOffer(job: Job) {
    this.previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.preview.set(job);
    setTimeout(() => document.getElementById('offer-close')?.focus(), 0);
  }
  closeOffer(restore = true) {
    this.preview.set(null);
    const previous = this.previous;
    if (restore)
      setTimeout(() => {
        if (
          !this.preview() &&
          previous?.isConnected &&
          !document.querySelector('[aria-modal="true"]')
        )
          previous.focus({ preventScroll: true });
      }, 0);
  }
  applyOffer(job: Job) {
    this.closeOffer(false);
    void this.s.startApply(job);
  }
  @HostListener('document:keydown', ['$event']) keyboard(event: KeyboardEvent) {
    if (!this.preview()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeOffer();
    }
    if (event.key !== 'Tab') return;
    const items = [
      ...document.querySelectorAll<HTMLElement>(
        '.offer-detail button:not(:disabled), .offer-detail a[href]',
      ),
    ];
    if (event.shiftKey && document.activeElement === items[0]) {
      event.preventDefault();
      items.at(-1)?.focus();
    } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
      event.preventDefault();
      items[0]?.focus();
    }
  }
  scrollTo(id: string, event: Event) {
    event.preventDefault();
    document.getElementById(id)?.scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      block: 'start',
    });
  }
  locations() {
    return this.s.publicLocations();
  }
  available() {
    return this.s.publicJobs().filter((j) => !this.location() || j.location === this.location());
  }
}
