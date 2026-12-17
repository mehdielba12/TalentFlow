import { TestBed } from '@angular/core/testing';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { PassportPicker } from './passport-picker';
import { ApplicationPassport } from './application-passport';
import { TalentPassport } from './talent-passport';
import { ApiService, ApiError } from './api';
import { SessionStore } from './stores/session.store';
import { PassportProfile, PassportSelection, PassportSharing } from './passport-models';

const profile: PassportProfile = {
  version: 4,
  updatedAt: '2026-10-21T12:00:00Z',
  content: {
    introduction: 'PRIVATE INTRODUCTION',
    skills: ['Angular', 'PRIVATE SKILL'],
    projects: [
      {
        id: 'shared-project',
        title: 'Selected project',
        context: 'Association dashboard',
        contribution: 'Components',
        result: 'Clear navigation',
        skills: ['Angular', 'PRIVATE SKILL'],
        links: [],
      },
      {
        id: 'hidden-project',
        title: 'PRIVATE PROJECT',
        context: 'Private context',
        contribution: 'Private contribution',
        result: '',
        skills: [],
        links: [],
      },
    ],
  },
};
function session() {
  TestBed.inject(SessionStore).user.set({ id: 'candidate', name: 'Candidate', role: 'Candidate' });
}

describe('Talent Passport sharing controls', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('loads the persisted version after a conflict instead of reusing the stale draft', async () => {
    let gets = 0;
    const request = vi.fn(async (_path: string, method = 'GET') => {
      if (method === 'PUT') throw new ApiError('Votre Passport a changé.', 409);
      return ++gets === 1
        ? profile
        : {
            ...profile,
            version: 5,
            content: { ...profile.content, introduction: 'Saved in another tab' },
          };
    });
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: { request } }] });
    session();
    const fixture = TestBed.createComponent(TalentPassport),
      editor = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    editor.edit();
    editor.draft.introduction = 'Stale local draft';
    await editor.save();
    expect(editor.editing()).toBe(true);
    expect(editor.error()).toContain('changé');
    editor.reloadStored();
    await vi.waitFor(() => expect(editor.profile()?.version).toBe(5));
    expect(editor.editing()).toBe(false);
    editor.edit();
    expect(editor.draft.introduction).toBe('Saved in another tab');
  });

  it('starts with no consent, fetches once and previews only explicitly selected elements', async () => {
    const request = vi.fn(async () => profile);
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: { request } }] });
    session();
    const fixture = TestBed.createComponent(PassportPicker),
      picker = fixture.componentInstance;
    let selected: PassportSelection | null = null,
      ready = false;
    picker.selection.subscribe((value) => (selected = value));
    picker.ready.subscribe((value) => (ready = value));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(request).toHaveBeenCalledTimes(1);
    expect(selected).toBeNull();
    expect(ready).toBe(true);
    picker.enabled = true;
    picker.changed();
    expect(ready).toBe(false);
    picker.toggleSkill('Angular', true);
    picker.toggleProject('shared-project', true);
    picker.reviewed = true;
    picker.emit();
    expect(ready).toBe(true);
    expect(selected).toEqual({
      version: 4,
      shareIntroduction: false,
      skills: ['Angular'],
      projectIds: ['shared-project'],
      expectedRevision: 0,
    });
    const preview = picker.preview();
    expect(JSON.stringify(preview)).not.toContain('PRIVATE');
    expect(preview.projects[0].skills).toEqual(['Angular']);
    picker.toggleSkill('Angular', false);
    expect(ready).toBe(false); // changing consent requires a fresh review
    expect(selected).toBeNull();
  });

  it('does not reuse previous consent after changing candidate accounts', async () => {
    let resolve!: (value: PassportProfile) => void;
    const pending = new Promise<PassportProfile>((done) => (resolve = done));
    const request = vi.fn().mockResolvedValueOnce(profile).mockReturnValue(pending);
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: { request } }] });
    session();
    const fixture = TestBed.createComponent(PassportPicker),
      picker = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    picker.enabled = picker.introduction = picker.reviewed = true;
    picker.emit();
    TestBed.inject(SessionStore).user.set({
      id: 'other-candidate',
      name: 'Other Candidate',
      role: 'Candidate',
    });
    fixture.detectChanges();
    expect(picker.profile()).toBeNull();
    expect(picker.enabled).toBe(false);
    expect(picker.reviewed).toBe(false);
    resolve({
      content: { introduction: '', skills: [], projects: [] },
      version: 0,
      updatedAt: null,
    });
    await pending;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('PRIVATE INTRODUCTION');
  });

  it('ignores a late snapshot from a dossier which has been closed in the UI', async () => {
    let resolveFirst!: (value: PassportSharing) => void;
    const first = new Promise<PassportSharing>((done) => (resolveFirst = done));
    const request = vi.fn((path: string) =>
      path.includes('/first/') ? first : Promise.resolve({ latest: null, revisions: [] }),
    );
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: { request } }] });
    session();
    const fixture = TestBed.createComponent(ApplicationPassport);
    fixture.componentRef.setInput('application', { id: 'first', status: 'Received' });
    fixture.detectChanges();
    fixture.componentRef.setInput('application', { id: 'second', status: 'Received' });
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    resolveFirst({
      latest: {
        id: 'snapshot',
        revision: 1,
        sourceVersion: 4,
        sharedAt: '2026-10-21T12:00:00Z',
        content: profile.content,
      },
      revisions: [],
    });
    await first;
    fixture.detectChanges();
    expect(fixture.componentInstance.displayed()).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('PRIVATE INTRODUCTION');
  });
});
