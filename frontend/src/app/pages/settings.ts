import { CompanyProfile, Workspace, RetentionPreview } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal, ChangeDetectorRef } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ThemeService } from '../ui/theme';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
import { JourneyAutomation } from '../core/journey-automation';
@Component({
  selector: 'tf-settings',
  imports: [...UI, CommonModule, FormsModule, Icon, JourneyAutomation],
  templateUrl: './settings.html',
  styleUrls: ['../../styles/administration.css', '../../styles/administration-settings.css'],
})
export class SettingsPage {
  private readonly view = inject(ChangeDetectorRef);
  private readonly document = inject(DOCUMENT);
  readonly s = inject(TalentFlowState);
  readonly theme = inject(ThemeService);
  company: CompanyProfile | null = null;
  loading = signal(false);
  workspaces = signal<Workspace[]>([]);
  preferences = {
    email_updates: true,
    email_interviews: true,
    journey_in_app: true,
    journey_email: false,
  };
  password = '';
  confirmation = '';
  expired = signal<RetentionPreview[] | null>(null);
  section = signal(this.s.isStaff() ? 'profile' : 'appearance');
  jumpTo(section: string) {
    this.section.set(section);
    const target = this.document.getElementById('settings-' + section);
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  }
  // IANA zones known to the browser; the API validates the chosen value.
  readonly timezones: string[] = Intl.supportedValuesOf('timeZone');
  constructor() {
    void this.load().catch((e) => this.s.error.set(e.message));
  }
  async load() {
    this.loading.set(true);
    try {
      this.preferences = await this.s.request('/notifications/preferences');
      this.workspaces.set(await this.s.request<Workspace[]>('/workspaces'));
      if (this.s.isStaff()) this.company = await this.s.request('/company');
    } finally {
      this.loading.set(false);
      this.view.markForCheck();
    }
  }
  async save() {
    const company = this.company;
    if (!company) return;
    await this.s.action(async () => {
      await this.s.request('/company', 'PUT', {
        name: company.name,
        description: company.description,
        website: company.website,
        retentionDays: company.retention_days,
        timezone: company.timezone,
        version: company.version,
      });
      await this.load();
      this.s.session.update((user) => (user ? { ...user, companyName: this.company?.name } : user));
      await this.s.refresh();
    }, 'Entreprise mise à jour.');
  }
  async logo(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    await this.s.action(async () => {
      const form = new FormData();
      form.append('file', file);
      await this.s.request('/company/logo', 'POST', form);
      await this.load();
    }, 'Logo enregistré.');
  }
  async switchCompany(id: string) {
    await this.s.action(async () => {
      await this.s.request('/workspaces/' + id + '/switch', 'POST', {});
      this.s.clearWorkspace();
      this.s.session.set(await this.s.request('/auth/me'));
      await this.s.refresh();
      await this.load();
      this.s.go('dashboard');
    });
  }
  async savePreferences() {
    await this.s.action(async () => {
      await this.s.request('/notifications/preferences', 'PUT', {
        emailUpdates: this.preferences.email_updates,
        emailInterviews: this.preferences.email_interviews,
        journeyInApp: this.preferences.journey_in_app,
        journeyEmail: this.preferences.journey_email,
      });
    }, 'Préférences enregistrées.');
  }
  async preview() {
    await this.s.action(async () => {
      this.expired.set(
        await this.s.request<RetentionPreview[]>('/company/retention/preview', 'POST', {}),
      );
    });
  }
  async purge() {
    await this.s.action(async () => {
      await this.s.request('/company/retention/run', 'POST', {});
      this.expired.set(null);
      await this.s.refresh();
    }, 'Dossiers expirés supprimés.');
  }
  async removeAccount() {
    await this.s.action(async () => {
      await this.s.request('/account', 'DELETE', {
        password: this.password,
        confirmation: this.confirmation,
      });
      this.s.session.set(null);
      this.password = '';
      this.s.go('careers');
    }, 'Votre compte et vos dossiers personnels ont été supprimés.');
  }
}
