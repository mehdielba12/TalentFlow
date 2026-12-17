import { inject } from '@angular/core';
import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { SessionStore } from './stores/session.store';
import { UiStore } from './stores/ui.store';
export const sessionInterceptor: HttpInterceptorFn = (request, next) => {
  const session = inject(SessionStore),
    ui = inject(UiStore),
    router = inject(Router);
  const scope = session.scope();
  const prepared = request.url.startsWith('/api/')
    ? request.clone({ setHeaders: { 'X-TalentFlow': 'web' } })
    : request;
  return next(prepared).pipe(
    catchError((error: HttpErrorResponse) => {
      if (
        error.status === 401 &&
        session.user() &&
        scope === session.scope() &&
        !request.url.includes('/auth/')
      ) {
        session.clear();
        ui.close();
        void router.navigate(['/login']);
      }
      if (error.status === 409 || error.status === 0) {
        ui.error.set(
          error.status === 409
            ? 'Ce dossier a changé. Rechargez les données avant de réessayer.'
            : 'Connexion interrompue. Réessayez lorsque le réseau sera disponible.',
        );
        ui.recoveryLabel.set(error.status === 409 ? 'Recharger les données' : 'Réessayer');
        ui.recovery.set(() => window.location.reload());
      }
      return throwError(() => error);
    }),
  );
};
