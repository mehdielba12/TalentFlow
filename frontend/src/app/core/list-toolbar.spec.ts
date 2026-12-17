import { TestBed } from '@angular/core/testing';
import { SimpleChange, signal } from '@angular/core';
import { ActivatedRoute, NavigationStart, provideRouter, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ListToolbar } from './list-toolbar';
import { TalentFlowState } from './state';
import { ApiService } from './api';
describe('paginated list lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });
  it('cancels a pending search when navigation to another page begins', async () => {
    vi.useFakeTimers();
    const events = new Subject<NavigationStart>();
    const api = { request: vi.fn(async () => ({ items: [], total: 0 })) };
    const navigate = vi.fn(async () => true);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: api },
        { provide: Router, useValue: { events, navigate } },
        { provide: ActivatedRoute, useValue: { queryParamMap: new Subject() } },
        { provide: TalentFlowState, useValue: {} },
      ],
    });
    const list = TestBed.runInInjectionContext(() => new ListToolbar());
    list.searchChanges.next();
    events.next(new NavigationStart(1, '/applications'));
    await vi.advanceTimersByTimeAsync(350);
    expect(navigate).not.toHaveBeenCalled();
    expect(api.request).not.toHaveBeenCalled();
  });
  it('submits an explicit search once and cancels its pending debounce', async () => {
    vi.useFakeTimers();
    const api = { request: vi.fn(async () => ({ items: [], total: 0 })) };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: api },
        { provide: TalentFlowState, useValue: { applicationTotal: signal(0) } },
      ],
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const list = TestBed.runInInjectionContext(() => new ListToolbar());
    list.searchChanges.next();
    list.search();
    await vi.advanceTimersByTimeAsync(350);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(api.request).toHaveBeenCalledTimes(1);
  });
  it('does not refetch when the parent accepts emitted rows', async () => {
    const api = {
      request: vi.fn(async () => ({ items: [{ id: 'job' }], total: 1, page: 1, pageSize: 10 })),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: api },
        {
          provide: TalentFlowState,
          useValue: { label: (value: string) => value, applicationTotal: signal(0) },
        },
      ],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const list = TestBed.runInInjectionContext(() => new ListToolbar<{ id: string }>());
    list.ngOnChanges({ kind: new SimpleChange(undefined, 'jobs', true) });
    await vi.waitFor(() => expect(list.loading()).toBe(false));
    list.ngOnChanges({ model: new SimpleChange([], [{ id: 'job' }], false) });
    expect(api.request).toHaveBeenCalledTimes(1);
  });
  it('ignores a late live invalidation while another route is opening', async () => {
    const events = new Subject<NavigationStart>();
    const api = { request: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 10 })) };
    const navigate = vi.fn(async () => true);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: api },
        { provide: Router, useValue: { events, navigate } },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: new Subject(),
            snapshot: {
              queryParamMap: { get: () => null },
              pathFromRoot: [{ url: [{ path: 'interviews' }] }],
            },
          },
        },
        { provide: TalentFlowState, useValue: { applicationTotal: signal(0) } },
      ],
    });
    const list = TestBed.runInInjectionContext(() => new ListToolbar());
    list.ngOnChanges({ kind: new SimpleChange(undefined, 'interviews', true) });
    await vi.waitFor(() => expect(list.loading()).toBe(false));
    events.next(new NavigationStart(2, '/careers'));
    list.ngOnChanges({ refreshKey: new SimpleChange(0, 1, false) });
    await list.load();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(api.request).toHaveBeenCalledTimes(1);
  });
});
