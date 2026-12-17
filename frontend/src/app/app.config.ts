import { ApplicationConfig, provideBrowserGlobalErrorListeners, LOCALE_ID } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeFr from '@angular/common/locales/fr';
registerLocaleData(localeFr);
import {
  ActivatedRouteSnapshot,
  provideRouter,
  ViewTransitionInfo,
  withViewTransitions,
} from '@angular/router';

import { routes } from './app.routes';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { sessionInterceptor } from './core/http.interceptor';

const leaf = (route: ActivatedRouteSnapshot) => {
  while (route.firstChild) route = route.firstChild;
  return route;
};
/** Animate only real page changes: query-string updates (filters, pagination) stay instant. */
function samePage({ transition, from, to }: ViewTransitionInfo) {
  const [a, b] = [leaf(from), leaf(to)];
  if (a.routeConfig === b.routeConfig && JSON.stringify(a.params) === JSON.stringify(b.params))
    transition.skipTransition();
}

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: LOCALE_ID, useValue: 'fr' },
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withViewTransitions({ skipInitialTransition: true, onViewTransitionCreated: samePage }),
    ),
    provideHttpClient(withInterceptors([sessionInterceptor])),
  ],
};
