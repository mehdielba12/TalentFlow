import { computed } from '@angular/core';
import { CHARTS, fillDays } from '../ui/charts';
import { Report, Invitation } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TalentFlowState } from '../core/state';
import { RelativeDate } from '../ui/relative-date';
import { Icon } from '../core/icon';
@Component({
  selector: 'tf-dashboard',
  imports: [...UI, ...CHARTS, CommonModule, FormsModule, Icon, RelativeDate],
  templateUrl: './dashboard.html',
  styleUrl: '../../styles/workspace-insights.css',
})
export class DashboardPage {
  readonly s = inject(TalentFlowState);
  readonly date = new Date();
  activityTotal = computed(() => this.trend().reduce((sum, point) => sum + point.count, 0));
  report = signal<Report | null>(null);
  insightsLoading = signal(true);
  chartError = signal('');
  trend = computed(() => fillDays(this.report()?.trend ?? []));
  pendingInvitations = signal<number | null>(null);
  constructor() {
    effect(() => {
      this.s.applications();
      this.loadInsights();
    });
  }
  private revision = 0;
  loadInsights() {
    const revision = ++this.revision;
    this.insightsLoading.set(true);
    this.chartError.set('');
    void this.s
      .request<Report>('/reports')
      .then((r) => {
        if (revision === this.revision) this.report.set(r);
      })
      .catch(() => {
        if (revision === this.revision) {
          this.report.set(null);
          this.chartError.set('Graphiques indisponibles. Utilisez Actualiser pour réessayer.');
        }
      })
      .finally(() => {
        if (revision === this.revision) this.insightsLoading.set(false);
      });
    if (this.s.isManager())
      void this.s
        .request<Invitation[]>('/admin/invitations')
        .then((rows) =>
          this.pendingInvitations.set(
            rows.filter((i) => !i.used_at && Date.parse(i.expires_at) > Date.now()).length,
          ),
        )
        .catch(() => this.pendingInvitations.set(null));
  }
  today() {
    return this.report()?.todayInterviews || 0;
  }
  funnel(stage: string) {
    return this.report()?.funnel?.find((f) => f.stage === stage);
  }
  upcoming() {
    return this.s
      .interviews()
      .filter((i) => !i.cancelled && Date.parse(i.starts_at) > Date.now())
      .slice(0, 2);
  }
}
