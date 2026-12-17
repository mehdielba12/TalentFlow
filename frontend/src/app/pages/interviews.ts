import { Interview, PageResult } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal, effect, ElementRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ListToolbar } from '../core/list-toolbar';
import { TalentFlowState } from '../core/state';
import { Subject, debounceTime } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Icon } from '../core/icon';
@Component({
  selector: 'tf-interviews',
  imports: [...UI, CommonModule, FormsModule, ListToolbar, Icon],
  templateUrl: './interviews.html',
  styleUrls: ['../../styles/recruiter-workspace.css', '../../styles/interviews-workspace.css'],
})
export class InterviewsPage {
  readonly s = inject(TalentFlowState);
  items = signal<Interview[]>([]);
  total = signal<number | null>(null);
  @ViewChild('scheduler') scheduler?: ElementRef<HTMLDetailsElement>;
  view = signal('list');
  week = signal(0);
  calendar = signal<Interview[]>([]);
  calendarPage = 1;
  calendarTotal = signal(0);
  calendarLoading = signal(false);
  private generation = 0;
  openPlanner() {
    if (!this.scheduler) return;
    this.scheduler.nativeElement.open = true;
    this.s.focusEditor('interview-planner');
  }
  duration(i: Interview) {
    return Math.max(0, Math.round((Date.parse(i.ends_at) - Date.parse(i.starts_at)) / 60000));
  }
  isToday(day: Date) {
    return day.toDateString() === new Date().toDateString();
  }
  selectorSearch = new Subject<{ kind: 'candidates' | 'interviewers'; q: string }>();
  constructor() {
    this.selectorSearch.pipe(debounceTime(300), takeUntilDestroyed()).subscribe(({ kind, q }) => {
      void this.s.interviewsStore.search(kind, q).catch((e) => this.s.error.set(e.message));
    });
    effect(() => {
      this.week();
      this.view();
      this.s.interviewsRevision();
      if (this.view() !== 'list') void this.loadCalendar();
    });
  }
  async loadCalendar(more = false) {
    const generation = ++this.generation;
    this.calendarLoading.set(true);
    this.calendarPage = more ? this.calendarPage + 1 : 1;
    const from = this.days()[0],
      to = new Date(from);
    to.setDate(to.getDate() + (this.view() === 'day' ? 1 : 7));
    try {
      const result = await this.s.request<PageResult<Interview>>(
        `/lists/interviews?pageSize=50&page=${this.calendarPage}&sort=oldest&from=${from.toISOString()}&to=${to.toISOString()}`,
      );
      if (generation !== this.generation) return;
      this.calendar.set(more ? [...this.calendar(), ...result.items] : result.items);
      this.calendarTotal.set(result.total);
    } catch (e) {
      this.s.error.set((e as Error).message);
    } finally {
      if (generation === this.generation) this.calendarLoading.set(false);
    }
  }
  conflict(i: Interview) {
    const draft = this.s.interview;
    return (
      !i.cancelled &&
      draft.interviewerId === i.interviewer_id &&
      !!draft.startsAt &&
      !!draft.endsAt &&
      Date.parse(draft.startsAt) < Date.parse(i.ends_at) &&
      Date.parse(draft.endsAt) > Date.parse(i.starts_at)
    );
  }
  get hours() {
    const starts = this.calendar().map((i) => new Date(i.starts_at).getHours());
    const first = Math.min(8, ...starts),
      last = Math.max(18, ...starts);
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  }
  days() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(
      d.getDate() +
        (this.view() === 'day' ? this.week() : -((d.getDay() + 6) % 7) + this.week() * 7),
    );
    return Array.from({ length: this.view() === 'day' ? 1 : 7 }, (_, i) => {
      const day = new Date(d);
      day.setDate(d.getDate() + i);
      return day;
    });
  }
  slot(day: Date, hour: number) {
    return this.calendar().filter((i) => {
      const d = new Date(i.starts_at);
      return d.toDateString() === day.toDateString() && d.getHours() === hour;
    });
  }
  outsideWeek() {
    return this.items().filter(
      (i) => !this.days().some((d) => d.toDateString() === new Date(i.starts_at).toDateString()),
    ).length;
  }
}
