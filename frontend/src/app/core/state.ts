import { InvitationsStore } from './stores/invitations.store';
import { DocumentsStore } from './stores/documents.store';
import { InterviewsStore } from './stores/interviews.store';
import { ApplicationsStore } from './stores/applications.store';
import { JobsStore } from './stores/jobs.store';
import { UiStore } from './stores/ui.store';
import { SessionStore } from './stores/session.store';
import { Injectable, signal, computed, effect, inject } from '@angular/core';
import { Router, NavigationEnd } from '@angular/router';
import { Job, Application, User, Interview, History, Dashboard, Company } from './models';
import { ApiService } from './api';
import type { PassportSelection } from './passport-models';
import { PageResult, Selector, PublicProfile } from './models';
@Injectable({ providedIn: 'root' })
export class TalentFlowState {
  readonly sessionStore = inject(SessionStore);
  readonly ui = inject(UiStore);
  readonly jobsStore = inject(JobsStore);
  readonly applicationsStore = inject(ApplicationsStore);
  readonly interviewsStore = inject(InterviewsStore);
  readonly documentsStore = inject(DocumentsStore);
  readonly invitationsStore = inject(InvitationsStore);
  readonly router = inject(Router);
  readonly api = inject(ApiService);
  readonly isCandidate = computed(() => this.session()?.role === 'Candidate');
  readonly isManager = computed(() => this.session()?.role === 'Manager');
  readonly isStaff = computed(() => !!this.session() && !this.isCandidate());
  candidateApplications = this.applicationsStore.candidateItems;
  candidateInterviews = this.interviewsStore.candidateItems;
  documents = this.documentsStore.items;
  candidateSelection = this.ui.candidateSelection;
  candidateHistory = this.applicationsStore.candidateHistory;
  selectedView = signal('dossier');
  adminUsers = this.invitationsStore.users;
  invitations = this.invitationsStore.invitations;
  notifications = this.invitationsStore.mail;
  applicationTotal = this.applicationsStore.total;
  applicationCvId = '';
  applicationPassport: PassportSelection | null = null;
  passportReady = signal(true);
  registration = { name: '', email: '' };
  passwordConfirmation = '';
  activationToken = '';
  invite = { name: '', email: '', role: 'Recruiter' };
  editingJob: Job | null = null;
  editingInterview: Interview | null = null;
  editInterview = { interviewerId: '', startsAt: '', endsAt: '', location: '' };
  feedbackInterview: Interview | null = null;
  feedback = { outcome: 'Positive', feedback: '' };
  session = this.sessionStore.user;
  page = signal('careers');
  busy = this.ui.busy;
  initialized = signal(false);
  error = this.ui.error;
  success = this.ui.success;
  jobs = this.jobsStore.items;
  applications = this.applicationsStore.items;
  users = signal<User[]>([]);
  interviews = this.interviewsStore.items;
  companies = signal<Company[]>([]);
  publicJobs = signal<Job[]>([]);
  publicLocations = signal<string[]>([]);
  dashboard = signal<Dashboard | null>(null);
  cvDocuments = computed(() => this.documents().filter((d) => d.kind === 'CV'));
  selected = this.ui.selected;
  selectedDocuments = this.documentsStore.selected;
  history = this.applicationsStore.history;
  applyJob = this.ui.applyJob;
  canWrite = computed(() => ['Manager', 'Recruiter'].includes(this.session()?.role || ''));
  interviewCandidates = this.interviewsStore.candidates;
  interviewers = this.interviewsStore.interviewers;
  jobsRevision = this.jobsStore.revision;
  applicationsRevision = this.applicationsStore.revision;
  interviewsRevision = this.interviewsStore.revision;
  email = '';
  password = '';
  companySlug = '';
  private readonly initialPath = window.location.pathname;
  showJobForm = false;
  newJob = { title: '', location: '', description: '' };
  application = { name: '', email: '', message: '' };
  interview = { applicationId: '', interviewerId: '', startsAt: '', endsAt: '', location: '' };
  nextStatus = '';
  note = '';
  readonly labels: Record<string, string> = {
    Received: 'Reçue',
    Shortlisted: 'Présélectionnée',
    Interview: 'Entretien',
    Offered: 'Offre proposée',
    Hired: 'Recrutée',
    Rejected: 'Refusée',
    Withdrawn: 'Retirée',
    Draft: 'Brouillon',
    Published: 'Publiée',
    Closed: 'Fermée',
    Cancelled: 'Annulé',
    Manager: 'Responsable',
    Recruiter: 'Recruteur',
    Viewer: 'Lecteur',
    Candidate: 'Candidat',
    Pending: 'À venir',
    Positive: 'Positif',
    Negative: 'Négatif',
    Neutral: 'Neutre',
  };
  // Pipeline rules come from the API (/api/pipeline) so they are defined once, server-side.
  private readonly pipeline = signal<Record<string, string[]>>({});
  get transitions(): Record<string, string[]> {
    return this.pipeline();
  }

  private previousFocus: HTMLElement | null = null;
  constructor() {
    this.page.set(window.location.pathname.split('/')[1] || 'careers');
    this.activationToken = new URLSearchParams(window.location.search).get('token') || '';
    this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        const previousPage = this.page();
        this.page.set(event.urlAfterRedirects.split('?')[0].split('/')[1] || 'careers');
        if (previousPage !== this.page())
          requestAnimationFrame(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
        if (
          ['jobs', 'applications', 'interviews', 'users', 'candidate', 'careers'].includes(
            this.page(),
          )
        )
          this.ui.viewUrls.set(this.page(), event.urlAfterRedirects);
        this.activationToken =
          this.router.parseUrl(event.urlAfterRedirects).queryParams['token'] || '';
        const company = this.routeCompany(event.urlAfterRedirects);
        if (this.initialized() && this.session() && previousPage !== this.page())
          void this.refresh().catch((e) => this.error.set(e.message));
        if (company && company !== this.companySlug) {
          this.companySlug = company;
          void this.action(() => this.loadCareers());
        }
      }
    });
    effect(() => {
      const open = !!(this.selected() || this.applyJob() || this.candidateSelection());
      queueMicrotask(() => {
        document.body.style.overflow = open ? 'hidden' : '';
        if (open && !this.previousFocus) {
          this.previousFocus = document.activeElement as HTMLElement;
          document.querySelector<HTMLElement>('[role="dialog"] button')?.focus();
        } else if (!open) {
          this.previousFocus?.focus();
          this.previousFocus = null;
        }
      });
    });
    void this.initialize();
  }
  modalKeyboard(event: KeyboardEvent) {
    if (!this.selected() && !this.applyJob() && !this.candidateSelection()) return;
    if (event.key === 'Escape') {
      this.selected.set(null);
      this.applyJob.set(null);
      this.candidateSelection.set(null);
    }
    if (event.key !== 'Tab') return;
    const items = [
      ...document.querySelectorAll<HTMLElement>(
        '[role="dialog"] button:not(:disabled),[role="dialog"] input:not(:disabled),[role="dialog"] select:not(:disabled),[role="dialog"] textarea:not(:disabled),[role="dialog"] a[href], [role="dialog"] summary',
      ),
    ].filter((item) => item.getClientRects().length > 0);
    const first = items[0],
      last = items.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    }
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }
  label(value: string) {
    return this.labels[value] || value;
  }
  async request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    return this.api.request<T>(path, method, body);
  }
  async action(work: () => Promise<void>, message = '') {
    return this.ui.action(work, message);
  }
  async initialize() {
    await this.action(async () => {
      // Public data and session restoration must succeed or fail independently.
      const results = await Promise.allSettled([this.loadPublicCompanies(), this.restoreSession()]);
      for (const result of results) {
        if (result.status === 'rejected')
          this.error.set(
            result.reason instanceof Error ? result.reason.message : 'Une erreur est survenue.',
          );
      }
    });
    this.initialized.set(true);
  }
  private routeCompany(url: string) {
    const segments = this.router.parseUrl(url).root.children['primary']?.segments;
    return segments?.[0]?.path === 'careers' ? segments[1]?.path || '' : '';
  }
  private async loadPublicCompanies() {
    const companies = await this.request<Company[]>('/public/companies');
    this.companies.set(companies);
    this.companySlug = this.routeCompany(window.location.pathname) || companies[0]?.slug || '';
    await this.loadCareers();
  }
  private async restoreSession() {
    await this.sessionStore.restore(this.api);
    if (this.session()) {
      await this.refresh();
      if (this.page() === 'login' || (this.initialPath === '/' && this.page() === 'careers'))
        this.go(this.isCandidate() ? 'candidate' : 'dashboard');
      else if (
        this.isCandidate() &&
        ['dashboard', 'jobs', 'applications', 'interviews', 'users'].includes(this.page())
      )
        this.go('candidate');
      else if (this.isStaff() && this.page() === 'candidate') this.go('dashboard');
      if (this.page() === 'users' && this.isManager()) await this.loadAdmin();
    } else if (
      ['candidate', 'dashboard', 'jobs', 'applications', 'interviews', 'users'].includes(
        this.page(),
      )
    ) {
      this.go('login');
    }
  }
  companyProfile = signal<PublicProfile | null>(null);
  private careersRevision = 0;
  async loadCareers() {
    const revision = ++this.careersRevision;
    this.companyProfile.set(null);
    this.publicJobs.set([]);
    this.publicLocations.set([]);
    if (!this.companies().length || !this.companySlug) return;
    const slug = encodeURIComponent(this.companySlug);
    const [profile, jobs, locations] = await Promise.all([
      this.request<PublicProfile>(`/public/${slug}/company`),
      this.request<PageResult<Job>>(`/public/${slug}/jobs/page?pageSize=10`),
      this.request<string[]>(`/public/${slug}/locations`),
    ]);
    if (revision !== this.careersRevision) return;
    this.companyProfile.set(profile);
    this.publicJobs.set(jobs.items);
    this.publicLocations.set(locations);
  }
  async changeCompany() {
    await this.action(async () => {
      await this.loadCareers();
      await this.router.navigate(['/careers', this.companySlug]);
    });
  }
  async refresh() {
    if (this.isCandidate()) {
      await this.refreshCandidate();
      return;
    }
    if (!this.session()) return;
    const page = this.page();
    if (page === 'dashboard') {
      const [dashboard, applications, interviews] = await Promise.all([
        this.request<Dashboard>('/dashboard'),
        this.request<PageResult<Application>>('/lists/applications?pageSize=5'),
        this.request<PageResult<Interview>>(
          '/lists/interviews?pageSize=5&sort=oldest&from=' + new Date().toISOString(),
        ),
      ]);
      if (this.page() !== page) return;
      this.dashboard.set(dashboard);
      this.applications.set(applications.items);
      this.interviews.set(interviews.items);
    }
    if (page === 'applications') {
      const pipeline = await this.request<{ transitions: Record<string, string[]> }>('/pipeline');
      this.pipeline.set(pipeline.transitions);
    }
    if (page === 'interviews') {
      const [candidates, interviewers] = await Promise.all([
        this.request<Selector[]>('/selectors/candidates'),
        this.request<Selector[]>('/selectors/interviewers'),
      ]);
      this.interviewCandidates.set(candidates);
      this.interviewers.set(interviewers);
    }
  }
  async login() {
    await this.action(async () => {
      await this.sessionStore.login(this.api, this.email, this.password);
      this.password = '';
      await this.refresh();
      this.go(this.isCandidate() ? 'candidate' : 'dashboard');
    });
  }
  async startDemo() {
    await this.action(async () => {
      await this.api.request('/demo/session', 'POST');
      await this.sessionStore.restore(this.api);
      await this.refresh();
      this.go('dashboard');
    });
  }
  async logout() {
    await this.action(async () => {
      await this.sessionStore.logout(this.api);
      this.ui.viewUrls.clear();
      this.selected.set(null);
      this.candidateSelection.set(null);
      this.candidateApplications.set([]);
      this.documents.set([]);
      this.adminUsers.set([]);
      this.applications.set([]);

      this.interviews.set([]);
      this.jobs.set([]);
      this.dashboard.set(null);
      this.go('careers');
      await this.loadCareers();
    });
  }
  clearWorkspace() {
    this.ui.viewUrls.clear();
    this.dashboard.set(null);
    this.ui.close();
    this.editingJob = null;
    this.editingInterview = null;
    this.feedbackInterview = null;
    this.newJob = { title: '', location: '', description: '' };
    this.interview = {
      applicationId: '',
      interviewerId: '',
      startsAt: '',
      endsAt: '',
      location: '',
    };
    this.jobsRevision.update((v) => v + 1);
    this.applicationsRevision.update((v) => v + 1);
    this.interviewsRevision.update((v) => v + 1);
  }
  async createJob() {
    await this.action(async () => {
      await this.jobsStore.save(this.newJob, this.editingJob);
      this.newJob = { title: '', location: '', description: '' };
      this.editingJob = null;
      this.showJobForm = false;
    }, 'Offre enregistrée.');
  }
  async changeJob(job: Job, state: string) {
    await this.action(async () => {
      const updated = await this.jobsStore.change(job, state);
      this.ui.undo.set(async () => {
        await this.jobsStore.change(updated, job.state);
        this.ui.undo.set(null);
      });
    }, 'Offre mise à jour.');
  }
  async openApplication(a: Application) {
    await this.action(async () => {
      await this.documentsStore.open(a.id);
      this.selected.set(a);
      this.selectedView.set('dossier');
      this.nextStatus = this.transitions[a.status]?.[0] || '';
      this.note = '';
      this.history.set([]);
      await this.applicationsStore.loadHistory(a.id);
    });
  }
  async changeStatus() {
    const a = this.selected();
    if (!a) return;
    await this.action(async () => {
      const updated = await this.applicationsStore.change(a, this.nextStatus, this.note);
      this.selected.set(updated);
      this.nextStatus = this.transitions[updated.status]?.[0] || '';
      this.note = '';
      await this.applicationsStore.loadHistory(a.id);
    }, 'Étape mise à jour.');
  }
  async apply() {
    const job = this.applyJob();
    if (!job || !this.passportReady()) return;
    await this.action(async () => {
      await this.applicationsStore.apply(
        job.id,
        this.application.message,
        this.applicationCvId,
        this.applicationPassport,
      );
      this.applyJob.set(null);
      this.application = { name: '', email: '', message: '' };
      await this.refreshCandidate();
    }, 'Votre candidature a bien été reçue.');
  }
  async schedule() {
    await this.action(async () => {
      await this.interviewsStore.mutate('/interviews', 'POST', {
        ...this.interview,
        startsAt: new Date(this.interview.startsAt).toISOString(),
        endsAt: new Date(this.interview.endsAt).toISOString(),
      });
      this.interview = {
        applicationId: '',
        interviewerId: '',
        startsAt: '',
        endsAt: '',
        location: '',
      };
      await this.refresh();
    }, 'Entretien planifié.');
  }
  go(page: string) {
    // Capture the current URL before leaving, including after a hard refresh.
    const currentPage = this.router.url.split('?')[0].split('/')[1];
    if (
      this.session() &&
      ['jobs', 'applications', 'interviews', 'users', 'candidate', 'careers'].includes(currentPage)
    )
      this.ui.viewUrls.set(currentPage, this.router.url);
    if (
      ['dashboard', 'jobs', 'applications', 'interviews', 'users'].includes(page) &&
      !this.isStaff()
    )
      page = this.session() ? 'candidate' : 'login';
    if (page === 'candidate' && !this.isCandidate()) page = this.session() ? 'dashboard' : 'login';
    if (page === 'users' && !this.isManager()) page = 'dashboard';
    this.selected.set(null);
    this.applyJob.set(null);
    this.candidateSelection.set(null);
    void this.router.navigateByUrl(this.ui.viewUrls.get(page) || '/' + page);
    this.error.set('');
    this.success.set('');
    if (page === 'users') void this.action(() => this.loadAdmin());
  }
  async reload() {
    await this.action(() => this.refresh());
  }
  async refreshCandidate() {
    await Promise.all([
      this.applicationsStore.loadCandidate(),
      this.interviewsStore.loadCandidate(),
      this.documentsStore.load(),
    ]);
    const documents = this.documents();
    if (!documents.some((d) => d.id === this.applicationCvId && d.kind === 'CV'))
      this.applicationCvId = documents.find((d) => d.kind === 'CV')?.id || '';
  }
  async uploadCv(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await this.action(async () => {
      const result = await this.documentsStore.upload(file);
      this.applicationCvId = result.id;
      await this.refreshCandidate();
      input.value = '';
    }, 'Votre CV a été ajouté.');
  }
  async startApply(job: Job) {
    if (!this.isCandidate()) {
      this.go('login');
      this.success.set('Connectez-vous avec un compte candidat pour postuler.');
      return;
    }
    await this.action(async () => {
      await this.refreshCandidate();
      this.application.message = '';
      this.applicationPassport = null;
      this.passportReady.set(true);
      this.applyJob.set(job);
    });
  }
  async register() {
    await this.action(async () => {
      await this.request('/auth/register', 'POST', this.registration);
    }, 'Consultez votre email pour choisir votre mot de passe et activer votre compte.');
  }
  async forgotPassword() {
    await this.action(async () => {
      await this.request('/auth/forgot-password', 'POST', { email: this.email });
    }, 'Si ce compte existe, un email de réinitialisation a été envoyé.');
  }
  async completeAccount() {
    if (this.password !== this.passwordConfirmation) {
      this.error.set('Les mots de passe ne correspondent pas.');
      return;
    }
    await this.action(async () => {
      await this.request(`/auth/${this.page()}`, 'POST', {
        token: this.activationToken,
        password: this.password,
      });
      this.password = '';
      this.passwordConfirmation = '';
      void this.router.navigate(['/login']);
    }, 'Votre compte est prêt. Connectez-vous.');
  }
  async openCandidate(a: Application) {
    await this.action(async () => {
      await this.documentsStore.open(a.id, true);
      await this.applicationsStore.loadHistory(a.id, true);
      this.candidateSelection.set(a);
    });
  }
  async loadAdmin() {
    await this.invitationsStore.load();
  }
  async sendInvitation() {
    await this.action(async () => {
      await this.invitationsStore.send(this.invite);
      this.invite = { name: '', email: '', role: 'Recruiter' };
    }, 'Invitation envoyée.');
  }
  async updateUser(
    user: User & { email: string; active: boolean; version: number },
    role: string,
    active: boolean,
  ) {
    await this.action(async () => {
      await this.invitationsStore.update(user, role, active);
      await this.refresh();
    }, 'Compte mis à jour.');
  }
  async retryNotification(id: string) {
    await this.action(async () => {
      await this.invitationsStore.retry(id);
    }, 'Nouvelle tentative planifiée.');
  }
  editJob(job: Job) {
    this.editingJob = job;
    this.newJob = { title: job.title, location: job.location, description: job.description };
    this.showJobForm = true;
    this.focusEditor('job-editor');
  }
  focusEditor(id: string) {
    requestAnimationFrame(() => {
      const editor = document.getElementById(id);
      editor?.scrollIntoView({
        block: 'start',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
      });
      editor?.querySelector<HTMLElement>('input,select,textarea')?.focus({ preventScroll: true });
    });
  }
  startEditInterview(interview: Interview) {
    this.editingInterview = interview;
    this.editInterview = {
      interviewerId: interview.interviewer_id || '',
      startsAt: this.localDate(interview.starts_at),
      endsAt: this.localDate(interview.ends_at),
      location: interview.location,
    };
    this.focusEditor('interview-editor');
  }
  localDate(value: string) {
    const date = new Date(value);
    return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  async saveInterview() {
    const i = this.editingInterview;
    if (!i) return;
    await this.action(async () => {
      await this.interviewsStore.mutate(`/interviews/${i.id}`, 'PUT', {
        ...this.editInterview,
        version: i.version,
        startsAt: new Date(this.editInterview.startsAt).toISOString(),
        endsAt: new Date(this.editInterview.endsAt).toISOString(),
      });
      this.editingInterview = null;
      await this.refresh();
    }, 'Entretien replanifié.');
  }
  async cancelInterview(i: Interview) {
    await this.action(async () => {
      await this.interviewsStore.mutate(`/interviews/${i.id}/cancel`, 'POST', {
        version: i.version,
      });
      await this.refresh();
    }, 'Entretien annulé et candidat informé.');
  }
  canFeedback(i: Interview) {
    return !i.cancelled && Date.parse(i.starts_at) <= Date.now();
  }
  startFeedback(i: Interview) {
    this.feedbackInterview = i;
    this.feedback = {
      outcome: i.outcome === 'Pending' ? 'Positive' : i.outcome || 'Positive',
      feedback: i.feedback || '',
    };
    this.focusEditor('feedback-editor');
  }
  async saveFeedback() {
    const i = this.feedbackInterview;
    if (!i) return;
    await this.action(async () => {
      await this.interviewsStore.mutate(`/interviews/${i.id}/feedback`, 'POST', {
        ...this.feedback,
        version: i.version,
      });
      this.feedbackInterview = null;
      await this.refresh();
    }, 'Évaluation enregistrée.');
  }
  async withdraw(a: Application) {
    await this.action(async () => {
      await this.applicationsStore.withdraw(a);
      await this.refreshCandidate();
    }, 'Candidature retirée et entretiens annulés.');
  }
  async deleteDocument(id: string) {
    await this.action(async () => {
      await this.documentsStore.delete(id);
      await this.refreshCandidate();
    }, 'Document supprimé, y compris dans les candidatures auxquelles il était joint.');
  }
  async replaceDocument(id: string, event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    await this.action(async () => {
      await this.documentsStore.replace(id, file);
      await this.refreshCandidate();
    }, 'Nouvelle version ajoutée. Les candidatures déjà envoyées conservent leur CV.');
  }
  async uploadAttachment(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    await this.action(async () => {
      await this.documentsStore.upload(file, 'Attachment');
      await this.refreshCandidate();
    }, 'Pièce jointe ajoutée.');
  }
  async attachDocument(applicationId: string, documentId: string) {
    if (!documentId) return;
    await this.action(async () => {
      await this.documentsStore.attach(applicationId, documentId);
    }, 'Pièce jointe envoyée à l’entreprise.');
  }
}
