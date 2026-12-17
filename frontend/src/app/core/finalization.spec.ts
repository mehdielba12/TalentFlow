import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  ActivatedRouteSnapshot,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accessGuard } from './access.guard';
import { ApiService } from './api';
import { TalentFlowState } from './state';
import { SessionStore } from './stores/session.store';
import { ReportsPage } from '../pages/reports';
import { provideHttpClient } from '@angular/common/http';
import { JourneyAutomation } from './journey-automation';

describe('finalization private flows', () => {
  afterEach(() => TestBed.resetTestingModule());
  const user = { id: 'manager', name: 'Manager', role: 'Manager', companyId: 'atlas' };
  function setup(request: ReturnType<typeof vi.fn>) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        { provide: ApiService, useValue: { request } },
        {
          provide: TalentFlowState,
          useFactory: () => {
            const session = TestBed.inject(SessionStore);
            return {
              session: session.user,
              sessionStore: session,
              request,
              error: { set: vi.fn() },
              isStaff: () => true,
            };
          },
        },
      ],
    });
    const session = TestBed.inject(SessionStore);
    session.user.set(user);
    return session;
  }
  it('keeps an existing session on network failure and refuses navigation', async () => {
    const session = setup(vi.fn().mockRejectedValue({ status: 0 }));
    const result = await TestBed.runInInjectionContext(() =>
      accessGuard(
        { data: { roles: ['Manager'] } } as unknown as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
      ),
    );
    expect(result).toBe(false);
    expect(session.user()).toEqual(user);
  });
  it('redirects an actually expired session to login', async () => {
    const session = setup(vi.fn().mockRejectedValue({ status: 401 }));
    const result = await TestBed.runInInjectionContext(() =>
      accessGuard(
        { data: { roles: ['Manager'] } } as unknown as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
      ),
    );
    expect(result).toBeInstanceOf(UrlTree);
    expect(session.user()).toBeNull();
  });
  it('accepts the same account restored while the first route is checking its session', async () => {
    let resolve!: (value: typeof user) => void;
    const pending = new Promise<typeof user>((done) => (resolve = done));
    const session = setup(vi.fn(() => pending));
    session.user.set(null);
    const result = TestBed.runInInjectionContext(() =>
      accessGuard(
        { data: { roles: ['Manager'] } } as unknown as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
      ),
    );
    session.user.set(user);
    resolve(user);
    expect(await result).toBe(true);
  });
  it('rejects an old session-check response after a workspace switch', async () => {
    let resolve!: (value: typeof user) => void;
    const pending = new Promise<typeof user>((done) => (resolve = done));
    const session = setup(vi.fn(() => pending));
    const result = TestBed.runInInjectionContext(() =>
      accessGuard(
        { data: { roles: ['Manager'] } } as unknown as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
      ),
    );
    session.user.set({ ...user, companyId: 'nova' });
    resolve(user);
    expect(await result).toBe(false);
    expect(session.user()?.companyId).toBe('nova');
  });
  it('can find a report job outside the initial 50 results and keeps its selection', async () => {
    const request = vi.fn(async (path: string) =>
      path.includes('/selectors/')
        ? path.includes('Rare')
          ? [{ id: 'rare', label: 'Rare job' }]
          : [{ id: 'first', label: 'First job' }]
        : {
            summary: { total: 0, hired: 0, average_days: 0 },
            funnel: [],
            daily: [],
            todayInterviews: 0,
          },
    );
    setup(request);
    const fixture = TestBed.createComponent(ReportsPage);
    await vi.waitFor(() => expect(fixture.componentInstance.jobs()[0]?.id).toBe('first'));
    const page = fixture.componentInstance;
    page.jobQuery = 'Rare';
    await page.searchJobs();
    page.job = 'rare';
    page.jobQuery = '';
    await page.searchJobs();
    expect(page.jobs().some((item) => item.id === 'rare')).toBe(true);
    expect(page.params()).toContain('job=rare');
  });
  it('discards a delayed trigger history after switching companies', async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise((done) => (resolve = done));
    const session = setup(vi.fn(() => pending));
    const fixture = TestBed.createComponent(JourneyAutomation);
    fixture.componentRef.setInput('applicationId', 'application-a');
    fixture.detectChanges();
    const loaded = fixture.componentInstance.loadEvents(1);
    session.user.set({ ...user, companyId: 'nova' });
    fixture.detectChanges();
    resolve({
      items: [
        { id: 'private', kind: 'Overdue', cycle: 1, recipientCount: 1, createdAt: '2030-01-01' },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    await loaded;
    expect(fixture.componentInstance.events()).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('private');
  });
});
