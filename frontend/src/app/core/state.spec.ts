import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi, describe, it, expect, afterEach } from 'vitest';
import { TalentFlowState } from './state';
import { ApiService, ApiError } from './api';

describe('application initialization', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });
  async function start(
    companies: { slug: string; name: string }[],
    path = '/careers',
    failed = '',
    signedIn = false,
    role = 'Manager',
  ) {
    window.history.replaceState({}, '', path);
    const api = {
      request: vi.fn(async (url: string) => {
        if (url === failed) throw new Error('Network unavailable');
        if (url === '/auth/me') {
          if (!signedIn) throw new ApiError('Unauthorized', 401);
          return { id: 'manager', name: 'Manager', role };
        }
        if (url === '/public/companies') return companies;
        if (url.endsWith('/company'))
          return { name: url.split('/')[2], description: '', website: '', has_logo: false };
        if (url === '/dashboard') return { company: 'entreprise', applications: 12 };
        if (url === '/pipeline') return { transitions: {} };
        if (url.includes('/page') || url.includes('/lists/'))
          return { items: [], total: 0, page: 1, pageSize: 10 };
        return [];
      }),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: signedIn,
        json: async () => ({ id: 'manager', name: 'Manager', role: 'Manager' }),
      })),
    );
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ApiService, useValue: api }],
    });
    const state = TestBed.inject(TalentFlowState);
    await vi.waitFor(() => expect(state.initialized()).toBe(true));
    return { state, api };
  }
  it('uses the first company without assuming demo data', async () => {
    const { state, api } = await start([{ slug: 'entreprise', name: 'Entreprise' }]);
    expect(state.companyProfile()?.name).toBe('entreprise');
    expect(api.request).not.toHaveBeenCalledWith('/public/atlas/company');
  });
  it('respects a company URL instead of silently selecting another company', async () => {
    const { state } = await start(
      [
        { slug: 'entreprise', name: 'Entreprise' },
        { slug: 'second', name: 'Second' },
      ],
      '/careers/second',
    );
    expect(state.companyProfile()?.name).toBe('second');
  });
  it.each(['Candidate', 'Manager'])(
    'keeps an explicit public careers URL when restoring a %s session',
    async (role) => {
      const { state } = await start(
        [{ slug: 'second', name: 'Second' }],
        '/careers/second',
        '',
        true,
        role,
      );
      expect(state.session()?.role).toBe(role);
      expect(state.page()).toBe('careers');
      expect(state.companyProfile()?.name).toBe('second');
    },
  );
  it('has a clean empty state when no company exists', async () => {
    const { state, api } = await start([]);
    expect(state.publicJobs()).toEqual([]);
    expect(state.error()).toBe('');
    expect(api.request.mock.calls.filter(([url]) => url.endsWith('/company'))).toEqual([]);
  });
  it('restores private data despite a failing public company list', async () => {
    const { state } = await start([], '/dashboard', '/public/companies', true);
    expect(state.session()?.id).toBe('manager');
    expect(state.dashboard()?.applications).toBe(12);
    expect(state.error()).toContain('Network unavailable');
  });
  it('restores the session despite a failing public profile', async () => {
    const { state } = await start(
      [{ slug: 'entreprise', name: 'Entreprise' }],
      '/dashboard',
      '/public/entreprise/company',
      true,
    );
    expect(state.dashboard()?.company).toBe('entreprise');
    expect(state.session()?.role).toBe('Manager');
  });
  it('does not download complete recruitment collections to open the dashboard', async () => {
    const { api } = await start([], '/dashboard', '', true);
    for (const path of ['/jobs', '/applications', '/interviews', '/users'])
      expect(api.request.mock.calls.some(([url]) => url === path)).toBe(false);
  });
  it('does not retain another company profile after a failed switch', async () => {
    const { state, api } = await start([
      { slug: 'entreprise', name: 'Entreprise' },
      { slug: 'second', name: 'Second' },
    ]);
    api.request.mockRejectedValue(new Error('Network unavailable'));
    state.companySlug = 'second';
    await expect(state.loadCareers()).rejects.toThrow();
    expect(state.companyProfile()).toBeNull();
    expect(state.publicJobs()).toEqual([]);
  });
});
