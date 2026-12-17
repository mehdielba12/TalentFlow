import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors, HttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { sessionInterceptor } from './http.interceptor';
import { SessionStore } from './stores/session.store';
import { UiStore } from './stores/ui.store';
import { ApiService } from './api';

describe('HTTP recovery and workspace isolation', () => {
  afterEach(() => TestBed.resetTestingModule());
  function setup() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([sessionInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    return {
      api: TestBed.inject(ApiService),
      http: TestBed.inject(HttpClient),
      backend: TestBed.inject(HttpTestingController),
      session: TestBed.inject(SessionStore),
      ui: TestBed.inject(UiStore),
    };
  }
  it('adds the mutation protection header and offers reload on a conflict', async () => {
    const { api, backend, ui } = setup();
    const response = api.request('/jobs/test', 'PATCH', {}).then(
      () => null,
      (e: { status: number }) => e,
    );
    const request = backend.expectOne('/api/jobs/test');
    expect(request.request.headers.get('X-TalentFlow')).toBe('web');
    request.flush({ detail: 'Version périmée' }, { status: 409, statusText: 'Conflict' });
    expect((await response)?.status).toBe(409);
    expect(ui.recoveryLabel()).toBe('Recharger les données');
    expect(ui.recovery()).not.toBeNull();
    backend.verify();
  });
  it('discards an old company response after a workspace switch', async () => {
    const { api, backend, session } = setup();
    session.user.set({ id: 'user', name: 'Manager', role: 'Manager', companyId: 'first' });
    const response = api.request('/lists/applications').then(
      () => null,
      (e: { status: number }) => e,
    );
    const request = backend.expectOne('/api/lists/applications');
    session.user.set({ id: 'user', name: 'Manager', role: 'Manager', companyId: 'second' });
    request.flush({ items: [{ name: 'Private first company' }] });
    expect((await response)?.status).toBe(409);
    backend.verify();
  });
  it('clears the session on expiry and offers retry after a network failure', async () => {
    const { api, backend, session, ui } = setup();
    session.user.set({ id: 'user', name: 'Manager', role: 'Manager' });
    const expired = api.request('/dashboard').catch((e) => e);
    backend.expectOne('/api/dashboard').flush({}, { status: 401, statusText: 'Unauthorized' });
    await expired;
    expect(session.user()).toBeNull();
    const failed = api.request('/public/companies').catch((e) => e);
    backend.expectOne('/api/public/companies').error(new ProgressEvent('error'));
    await failed;
    expect(ui.recoveryLabel()).toBe('Réessayer');
    expect(ui.recovery()).not.toBeNull();
    backend.verify();
  });
  it('does not redirect a logged-out user because of a stale private response', async () => {
    const { api, backend, session } = setup();
    session.user.set({ id: 'user', name: 'Manager', role: 'Manager' });
    const request = api.request('/reports').catch(() => null);
    session.clear();
    backend.expectOne('/api/reports').flush({}, { status: 401, statusText: 'Unauthorized' });
    await request;
    expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
  });
});
