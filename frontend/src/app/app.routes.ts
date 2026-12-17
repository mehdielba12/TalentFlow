import { Routes } from '@angular/router';

import { accessGuard } from './core/access.guard';

const staff = { canActivate: [accessGuard], data: { roles: ['Manager', 'Recruiter', 'Viewer'] } };
export const routes: Routes = [
  { path: '', redirectTo: 'careers', pathMatch: 'full' },
  { path: 'careers', loadComponent: () => import('./pages/careers').then((m) => m.CareersPage) },
  {
    path: 'careers/:company',
    loadComponent: () => import('./pages/careers').then((m) => m.CareersPage),
  },
  { path: 'login', loadComponent: () => import('./pages/login').then((m) => m.LoginPage) },
  {
    path: 'dashboard',
    loadComponent: () => import('./pages/dashboard').then((m) => m.DashboardPage),
    ...staff,
  },
  { path: 'jobs', loadComponent: () => import('./pages/jobs').then((m) => m.JobsPage), ...staff },
  {
    path: 'applications',
    loadComponent: () => import('./pages/applications').then((m) => m.ApplicationsPage),
    ...staff,
  },
  {
    path: 'interviews',
    loadComponent: () => import('./pages/interviews').then((m) => m.InterviewsPage),
    ...staff,
  },
  {
    path: 'operations',
    loadComponent: () => import('./pages/operations').then((m) => m.OperationsPage),
    canActivate: [accessGuard],
    data: { roles: ['Manager'] },
  },
  {
    path: 'integrations',
    loadComponent: () => import('./pages/integrations').then((m) => m.IntegrationsPage),
    ...staff,
  },
  {
    path: 'reports',
    loadComponent: () => import('./pages/reports').then((m) => m.ReportsPage),
    ...staff,
  },
  {
    path: 'settings',
    loadComponent: () => import('./pages/settings').then((m) => m.SettingsPage),
    canActivate: [accessGuard],
    data: { roles: ['Manager', 'Recruiter', 'Viewer', 'Candidate'] },
  },
  {
    path: 'notifications',
    loadComponent: () => import('./pages/notifications').then((m) => m.NotificationsPage),
    canActivate: [accessGuard],
    data: { roles: ['Manager', 'Recruiter', 'Viewer', 'Candidate'] },
  },
  {
    path: 'candidate',
    loadComponent: () => import('./pages/candidate').then((m) => m.CandidatePage),
    canActivate: [accessGuard],
    data: { roles: ['Candidate'] },
  },
  {
    path: 'users',
    loadComponent: () => import('./pages/users').then((m) => m.UsersPage),
    canActivate: [accessGuard],
    data: { roles: ['Manager'] },
  },
  ...['register', 'forgot-password', 'verify-email', 'reset-password', 'accept-invitation'].map(
    (path) => ({ path, loadComponent: () => import('./pages/account').then((m) => m.AccountPage) }),
  ),
  { path: '**', redirectTo: 'careers' },
];
