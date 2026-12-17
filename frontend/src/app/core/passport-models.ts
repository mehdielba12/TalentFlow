export interface PassportLink {
  label: string;
  url: string;
}
export interface PassportProject {
  id: string;
  title: string;
  context: string;
  contribution: string;
  result: string;
  skills: string[];
  links: PassportLink[];
}
export interface PassportContent {
  introduction: string;
  skills: string[];
  projects: PassportProject[];
}
export interface PassportProfile {
  content: PassportContent;
  version: number;
  updatedAt: string | null;
}
export interface PassportSelection {
  version: number;
  shareIntroduction: boolean;
  skills: string[];
  projectIds: string[];
  expectedRevision: number;
}
export interface PassportRevision {
  id: string;
  revision: number;
  sourceVersion: number;
  sharedAt: string;
}
export interface PassportSnapshot extends PassportRevision {
  content: PassportContent;
}
export interface PassportSharing {
  latest: PassportSnapshot | null;
  revisions: PassportRevision[];
}
export interface PassportReference {
  snapshotId: string;
  projectId: string;
}
export const emptyPassport = (): PassportContent => ({
  introduction: '',
  skills: [],
  projects: [],
});
