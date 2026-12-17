import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionStore } from './stores/session.store';
import { ApplicationsStore } from './stores/applications.store';
import { InterviewsStore } from './stores/interviews.store';
import { JobsStore } from './stores/jobs.store';
const mock = { connect: vi.fn(() => vi.fn()) };
import { LiveUpdates, LIVE_CONNECTOR } from './live-updates';
afterEach(() => {
  TestBed.resetTestingModule();
  vi.clearAllMocks();
});
it('keeps one connection for renewed session objects and replaces it only when scope changes', async () => {
  TestBed.configureTestingModule({
    providers: [
      { provide: LIVE_CONNECTOR, useValue: async () => ({ connectLive: mock.connect }) },
      { provide: ApplicationsStore, useValue: { revision: signal(0) } },
      { provide: InterviewsStore, useValue: { revision: signal(0) } },
      { provide: JobsStore, useValue: { revision: signal(0) } },
    ],
  });
  const session = TestBed.inject(SessionStore);
  const user = { id: 'manager', name: 'Manager', role: 'Manager', companyId: 'atlas' };
  session.user.set(user);
  TestBed.inject(LiveUpdates);
  TestBed.tick();
  await vi.waitFor(() => expect(mock.connect).toHaveBeenCalledTimes(1));
  session.user.set({ ...user, name: 'Updated name' });
  TestBed.tick();
  await Promise.resolve();
  await Promise.resolve();
  expect(mock.connect).toHaveBeenCalledTimes(1);
  session.user.set({ ...user, companyId: 'nova' });
  TestBed.tick();
  await vi.waitFor(() => expect(mock.connect).toHaveBeenCalledTimes(2));
  expect(mock.connect.mock.results[0].value).toHaveBeenCalledTimes(1);
});
