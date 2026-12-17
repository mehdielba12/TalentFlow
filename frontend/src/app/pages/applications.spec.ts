import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApplicationsPage } from './applications';
import { TalentFlowState } from '../core/state';
import { Application } from '../core/models';
import { CdkDragDrop } from '@angular/cdk/drag-drop';
import { provideRouter } from '@angular/router';

describe('optimistic Kanban', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('does not refetch the board when its own response updates the columns', async () => {
    const request = vi.fn(async () => [
      { stage: 'Received', items: [], total: 0, page: 1, pageSize: 10 },
    ]);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: TalentFlowState,
          useValue: {
            applicationsRevision: signal(0),
            request,
            error: signal(''),
          },
        },
      ],
    });
    const page = TestBed.runInInjectionContext(() => new ApplicationsPage());
    page.view.set('kanban');
    TestBed.tick();
    await vi.waitFor(() => expect(page.board().length).toBe(1));
    TestBed.tick();
    expect(request).toHaveBeenCalledTimes(1);
    expect(page.boardLoading()).toBe(false);
  });
  it('rolls back a version conflict and keeps the original version for the next attempt', async () => {
    let reject!: (error: Error) => void;
    const change = vi.fn(() => new Promise<Application>((_, fail) => (reject = fail)));
    const state = {
      applicationsRevision: signal(0),
      canWrite: () => true,
      transitions: { Received: ['Shortlisted'] },
      applicationsStore: { change },
      error: signal(''),
      success: signal(''),
    };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: TalentFlowState, useValue: state }],
    });
    const page = TestBed.runInInjectionContext(() => new ApplicationsPage());
    const application = {
      id: 'a',
      name: 'Candidate',
      status: 'Received',
      version: 7,
    } as Application;
    page.board.set([
      { stage: 'Received', items: [application], total: 1, page: 1, pageSize: 10 },
      { stage: 'Shortlisted', items: [], total: 0, page: 1, pageSize: 10 },
    ]);
    const before = page.board();
    const pending = page.drop({
      item: { data: application },
      container: { data: 'Shortlisted' },
    } as CdkDragDrop<string, string, Application>);
    expect(page.column('Shortlisted')[0].status).toBe('Shortlisted');
    reject(new Error('Version périmée'));
    await pending;
    expect(page.board()).toEqual(before);
    expect(page.column('Received')[0].version).toBe(7);
    expect(state.error()).toContain('Version périmée');
  });
});
