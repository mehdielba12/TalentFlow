import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { SessionStore } from './stores/session.store';
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionStore);
  async request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const scope = this.session.scope();
    try {
      const result = await firstValueFrom(this.http.request<T>(method, `/api${path}`, { body }));
      if (
        !path.startsWith('/auth/') &&
        !path.startsWith('/public/') &&
        scope !== this.session.scope()
      )
        throw new ApiError('Le contexte a changé. Rechargez les données.', 409);
      return result;
    } catch (error) {
      if (!(error instanceof HttpErrorResponse)) throw error;
      throw new ApiError(
        error.error?.detail ||
          (error.status === 401
            ? 'Connectez-vous avec un compte actif.'
            : error.status === 409
              ? 'Ce dossier a changé. Rechargez les données.'
              : error.status === 403
                ? 'Vous ne disposez pas des droits nécessaires.'
                : 'Le service est indisponible. Réessayez.'),
        error.status,
      );
    }
  }
}
