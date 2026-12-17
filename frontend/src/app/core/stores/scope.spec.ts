import { TestBed } from '@angular/core/testing';
import { describe, it, expect, afterEach } from 'vitest';
import { SessionStore } from './session.store';
import { ApplicationsStore } from './applications.store';
import { DocumentsStore } from './documents.store';
import { UiStore } from './ui.store';
import { ApiService } from '../api';
import { Application } from '../models';
describe('domain store isolation', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('clears cached dossiers, document selectors and open modals on company switch', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: {} }] });
    const session = TestBed.inject(SessionStore),
      applications = TestBed.inject(ApplicationsStore),
      documents = TestBed.inject(DocumentsStore),
      ui = TestBed.inject(UiStore);
    session.user.set({ id: 'manager', name: 'Manager', role: 'Manager', companyId: 'first' });
    TestBed.tick();
    const old = { id: 'private', name: 'First company' } as Application;
    applications.items.set([old]);
    documents.selected.set([{ id: 'cv', filename: 'private.pdf' }]);
    ui.selected.set(old);
    session.user.set({ id: 'manager', name: 'Manager', role: 'Manager', companyId: 'second' });
    TestBed.tick();
    expect(applications.items()).toEqual([]);
    expect(documents.selected()).toEqual([]);
    expect(ui.selected()).toBeNull();
  });
});
