import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DecisionRoom } from './decision-room';
import { CandidateJourney } from './candidate-journey';
import { ApiService } from './api';
import { SessionStore } from './stores/session.store';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
const room = (criterion: string) => ({
  criteria: [criterion],
  panel: [],
  reviews: [],
  version: 1,
  revealed: false,
  conclusion: null,
  reason: '',
  decidedBy: null,
  decidedAt: null,
});

describe('decision and journey context isolation', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('ignores an older private room response after opening another dossier', async () => {
    const first = deferred<ReturnType<typeof room>>(),
      second = deferred<ReturnType<typeof room>>();
    const request = vi.fn((path: string) =>
      path.includes('/first/') ? first.promise : second.promise,
    );
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: { request } }] });
    TestBed.inject(SessionStore).user.set({
      id: 'manager',
      name: 'Manager',
      role: 'Manager',
      companyId: 'atlas',
    });
    const fixture = TestBed.createComponent(DecisionRoom);
    fixture.componentRef.setInput('application', { id: 'first', status: 'Interview' });
    fixture.detectChanges();
    fixture.componentRef.setInput('application', { id: 'second', status: 'Interview' });
    fixture.detectChanges();
    second.resolve(room('Current dossier'));
    await vi.waitFor(() =>
      expect(fixture.componentInstance.room()?.criteria).toEqual(['Current dossier']),
    );
    first.resolve(room('PRIVATE PREVIOUS DOSSIER'));
    await first.promise;
    fixture.detectChanges();
    expect(fixture.componentInstance.room()?.criteria).toEqual(['Current dossier']);
    expect(fixture.nativeElement.textContent).not.toContain('PRIVATE PREVIOUS DOSSIER');
  });

  it('clears a previous company journey while a new context is loading', async () => {
    const second = deferred<null>();
    let calls = 0;
    const request = vi.fn(() =>
      ++calls === 1
        ? Promise.resolve({
            plan: {
              nextStep: 'Old company promise',
              actionOwner: 'Team',
              dueAt: '2030-01-01T12:00:00Z',
              publishedAt: '2026-10-21T12:00:00Z',
              details: '',
              completedAt: null,
              version: 1,
            },
            status: 'Interview',
          })
        : second.promise,
    );
    TestBed.configureTestingModule({
      imports: [CandidateJourney],
      providers: [{ provide: ApiService, useValue: { request } }],
    });
    await TestBed.compileComponents();
    const session = TestBed.inject(SessionStore);
    session.user.set({ id: 'manager', name: 'Manager', role: 'Manager', companyId: 'atlas' });
    const fixture = TestBed.createComponent(CandidateJourney);
    fixture.componentRef.setInput('application', { id: 'dossier', status: 'Interview' });
    fixture.componentRef.setInput('staff', true);
    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.view()?.plan?.nextStep).toBe('Old company promise'),
    );
    session.user.set({ id: 'manager', name: 'Manager', role: 'Manager', companyId: 'nova' });
    fixture.detectChanges();
    expect(fixture.componentInstance.view()).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Old company promise');
    second.resolve(null);
  });

  it('does not offer candidate completion for a team task or a closed dossier', async () => {
    let status = 'Interview',
      owner = 'Team';
    const request = vi.fn(async () => ({
      status,
      plan: {
        nextStep: 'Prochaine étape',
        details: '',
        actionOwner: owner,
        dueAt: '2030-01-01T12:00:00Z',
        publishedAt: '2026-10-21T12:00:00Z',
        completedAt: null,
        version: 1,
      },
    }));
    TestBed.configureTestingModule({
      imports: [CandidateJourney],
      providers: [{ provide: ApiService, useValue: { request } }],
    });
    await TestBed.compileComponents();
    TestBed.inject(SessionStore).user.set({
      id: 'candidate',
      name: 'Candidate',
      role: 'Candidate',
    });
    const fixture = TestBed.createComponent(CandidateJourney);
    fixture.componentRef.setInput('application', { id: 'dossier', status });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('J’ai terminé cette étape');
    status = 'Rejected';
    owner = 'Candidate';
    await fixture.componentInstance.load();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('J’ai terminé cette étape');
    expect(fixture.nativeElement.textContent).toContain('Le parcours est terminé');
  });
});
