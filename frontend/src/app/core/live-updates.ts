import { Injectable, InjectionToken, inject, signal, effect, untracked } from '@angular/core';
import { SessionStore } from './stores/session.store';
import { ApplicationsStore } from './stores/applications.store';
import { InterviewsStore } from './stores/interviews.store';
import { JobsStore } from './stores/jobs.store';
export const LIVE_CONNECTOR = new InjectionToken<() => Promise<typeof import('./live-connection')>>(
  'LIVE_CONNECTOR',
  {
    providedIn: 'root',
    factory: () => () => import('./live-connection'),
  },
);
@Injectable({ providedIn: 'root' })
export class LiveUpdates {
  private session = inject(SessionStore);
  private connector = inject(LIVE_CONNECTOR);
  private applications = inject(ApplicationsStore);
  private interviews = inject(InterviewsStore);
  private jobs = inject(JobsStore);
  readonly revision = signal(0);
  readonly connected = signal(false);
  constructor() {
    effect((onCleanup) => {
      const scope = this.session.scope();
      const user = untracked(() => this.session.user());
      if (!user || user.role === 'Candidate') return;
      let stopped = false;
      let stop: (() => void) | undefined;
      onCleanup(() => {
        stopped = true;
        this.connected.set(false);
        stop?.();
      });
      void this.connector()
        .then(({ connectLive }) => {
          if (stopped) return;
          stop = connectLive(
            (kind) => {
              if (stopped || scope !== this.session.scope()) return;
              if (kind === 'all' || kind === 'applications')
                this.applications.revision.update((v) => v + 1);
              if (kind === 'all' || kind === 'interviews')
                this.interviews.revision.update((v) => v + 1);
              if (kind === 'all' || kind === 'jobs') this.jobs.revision.update((v) => v + 1);
              this.revision.update((v) => v + 1);
            },
            (connected) => {
              if (!stopped) this.connected.set(connected);
            },
          );
        })
        .catch(() => {
          if (!stopped) this.connected.set(false);
        });
    });
  }
}
