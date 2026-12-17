import { Application, BoardColumn } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal, effect, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TalentFlowState } from '../core/state';
import { ListToolbar } from '../core/list-toolbar';
import { CdkDrag, CdkDropList, CdkDropListGroup, CdkDragDrop } from '@angular/cdk/drag-drop';
import { ActivatedRoute } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { Icon } from '../core/icon';
import { JourneyAttention } from '../core/journey-attention';
@Component({
  selector: 'tf-applications',
  imports: [
    ...UI,
    CommonModule,
    FormsModule,
    ListToolbar,
    CdkDrag,
    CdkDropList,
    CdkDropListGroup,
    Icon,
    JourneyAttention,
  ],
  templateUrl: './applications.html',
  styleUrls: ['../../styles/recruiter-workspace.css', '../../styles/applications-workspace.css'],
})
export class ApplicationsPage {
  items = signal<Application[]>([]);
  readonly s = inject(TalentFlowState);
  readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  view = signal('table');
  board = signal<BoardColumn[]>([]);
  boardLoading = signal(false);
  moving = signal(false);
  private boardGeneration = 0;
  constructor() {
    effect(() => {
      this.s.applicationsRevision();
      this.query();
      if (this.view() === 'kanban') untracked(() => void this.loadBoard());
    });
  }
  async loadBoard(stage?: string) {
    const generation = ++this.boardGeneration;
    this.boardLoading.set(true);
    try {
      const current = this.board().find((c) => c.stage === stage);
      const params = new URLSearchParams();
      const query = this.query();
      for (const key of ['q', 'job', 'sort']) if (query?.get(key)) params.set(key, query.get(key)!);
      if (query?.get('from')) params.set('from', new Date(query.get('from')!).toISOString());
      if (query?.get('to'))
        params.set('to', new Date(Date.parse(query.get('to')!) + 86400000).toISOString());
      const selectedStage = stage || query?.get('state');
      if (selectedStage) params.set('stage', selectedStage);
      if (stage) params.set('page', String((current?.page || 0) + 1));
      const columns = await this.s.request<BoardColumn[]>('/applications/board?' + params);
      if (generation !== this.boardGeneration) return;
      this.board.update((old) =>
        stage
          ? old.map((c) =>
              c.stage === stage ? { ...columns[0], items: [...c.items, ...columns[0].items] } : c,
            )
          : columns,
      );
    } catch (e) {
      this.s.error.set((e as Error).message);
    } finally {
      this.boardLoading.set(false);
    }
  }
  total(stage: string) {
    return this.board().find((c) => c.stage === stage)?.total || 0;
  }
  async drop(event: CdkDragDrop<string, string, Application>) {
    const a = event.item.data,
      stage = event.container.data;
    if (this.moving() || !this.s.canWrite() || !this.s.transitions[a.status]?.includes(stage))
      return;
    const previous = this.board();
    ++this.boardGeneration;
    this.moving.set(true);
    this.board.set(
      previous.map((c) =>
        c.stage === a.status
          ? { ...c, total: c.total - 1, items: c.items.filter((item) => item.id !== a.id) }
          : c.stage === stage
            ? { ...c, total: c.total + 1, items: [{ ...a, status: stage }, ...c.items] }
            : c,
      ),
    );
    try {
      await this.s.applicationsStore.change(a, stage);
      this.s.success.set('Étape mise à jour.');
    } catch (error) {
      this.board.set(previous);
      this.s.error.set((error as Error).message);
    } finally {
      this.moving.set(false);
    }
  }
  readonly stages = [
    'Received',
    'Shortlisted',
    'Interview',
    'Offered',
    'Hired',
    'Rejected',
    'Withdrawn',
  ];
  column(stage: string) {
    return this.board().find((c) => c.stage === stage)?.items || [];
  }
  async choose(a: Application, stage: string) {
    await this.s.openApplication(a);
    if (this.s.selected()?.id === a.id) this.s.nextStatus = stage;
  }
}
