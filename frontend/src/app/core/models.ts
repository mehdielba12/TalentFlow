export interface Job {
  id: string;
  title: string;
  location: string;
  description: string;
  state: string;
  version: number;
  applications: number;
  company: string;
}
export interface Application {
  candidate_id?: string | null;
  cv_id?: string;
  cv_filename?: string;
  company?: string;
  id: string;
  name: string;
  email: string;
  message: string;
  job_title: string;
  status: string;
  version: number;
  created_at: string;
}
export interface User {
  id: string;
  name: string;
  role: string;
}
export interface Interview {
  interviewer_id?: string;
  application_id?: string;
  cancelled?: boolean;
  version?: number;
  outcome?: string;
  feedback?: string;
  company?: string;
  id: string;
  candidate: string;
  job_title: string;
  interviewer: string;
  starts_at: string;
  ends_at: string;
  location: string;
}
export interface History {
  id: number;
  actor: string;
  old_status: string;
  new_status: string;
  note: string;
  created_at: string;
}
export interface Dashboard {
  company: string;
  published_jobs: number;
  applications: number;
  received: number;
  hired: number;
  upcoming: number;
}
export interface Company {
  slug: string;
  name: string;
}
export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface Selector {
  id: string;
  label: string;
}
export interface BoardColumn {
  stage: string;
  items: Application[];
  total: number;
  page: number;
  pageSize: number;
}
export interface Report {
  summary: { total: number; hired: number; average_days: number };
  funnel: { stage: string; entered: number; conversion: number }[];
  daily: { day: string; count: number }[];
  todayInterviews: number;
  trend?: { day: string; count: number }[];
  statuses?: { status: string; count: number }[];
  jobs?: { job_id: string; title: string; applications: number; hired: number }[];
  stageDays?: { stage: string; days: number }[];
}
export interface AdminUser extends User {
  email: string;
  active: boolean;
  version: number;
}
export interface Invitation {
  id: string;
  email: string;
  role: string;
  used_at: string | null;
  expires_at: string;
}
export interface MailNotification {
  cancelled_at?: string | null;
  id: string;
  recipient: string;
  subject: string;
  attempts: number;
  sent_at: string | null;
  last_error: string | null;
}
export interface DocumentRef {
  id: string;
  filename: string;
  kind: string;
}
export interface PublicProfile {
  name: string;
  description: string;
  website: string;
  has_logo: boolean;
}
export interface CompanyProfile extends PublicProfile {
  id: string;
  slug: string;
  retention_days: number;
  timezone: string;
  version: number;
}
export interface Workspace {
  id: string;
  slug: string;
  name: string;
  role: string;
}
export interface RetentionPreview {
  id: string;
  name: string;
  status: string;
  closed_at: string | null;
}
export interface Notification {
  id: string;
  subject: string;
  body: string;
  read_at: string | null;
  created_at: string;
}
export interface NotificationPage {
  items: Notification[];
  counts: { total: number; unread: number };
  page: number;
}
export interface CalendarStatus {
  providers: { provider: string; configured: boolean }[];
  connections: { provider: string }[];
  pending: { provider: string; attempts: number; last_error: string | null }[];
}
export interface Availability {
  id: string;
  user_id: string;
  starts_at: string;
  ends_at: string;
  name: string;
}
export interface Operations {
  mail: { pending: number; failed: number }[];
  calendar: { failed: number }[];
  backups: { created_at: string }[];
}
