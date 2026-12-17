import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { TalentFlowState } from './state';
import { ApiService } from './api';
import { Session } from './stores/session.store';
import { UiStore } from './stores/ui.store';
export const accessGuard: CanActivateFn = async (route) => {
  const router = inject(Router);
  const state = inject(TalentFlowState);
  const api = inject(ApiService);
  const ui = inject(UiStore);
  const scope = state.sessionStore.scope();
  try {
    const user = await api.request<Session>('/auth/me');
    const returnedScope = `${user.id}:${user.companyId || ''}:${user.role}`;
    if (scope !== state.sessionStore.scope() && returnedScope !== state.sessionStore.scope())
      return false;
    state.session.set(user);
    const allowed = route.data?.['roles'] as string[];
    return (
      allowed.includes(user.role) ||
      router.createUrlTree([user.role === 'Candidate' ? '/candidate' : '/dashboard'])
    );
  } catch (error) {
    if (scope !== state.sessionStore.scope()) return false;
    if ((error as { status?: number }).status === 401) {
      state.session.set(null);
      return router.createUrlTree(['/login']);
    }
    ui.error.set(
      'Impossible de vérifier votre accès. Réessayez lorsque le service sera disponible.',
    );
    ui.recoveryLabel.set('Réessayer');
    ui.recovery.set(() => window.location.reload());
    return false;
  }
};
