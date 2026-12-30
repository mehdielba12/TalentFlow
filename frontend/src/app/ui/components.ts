import { DecimalPipe } from '@angular/common';
import { Component, input, output } from '@angular/core';
import { Icon } from '../core/icon';
import { DEPTH, TfTilt } from './depth';
const labels: Record<string, string> = {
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
};
@Component({
  selector: 'tf-button',
  template: `<button
    [type]="type()"
    [class]="variant()"
    [disabled]="disabled()"
    (click)="pressed.emit($event)"
  >
    <ng-content />
  </button>`,
})
export class TfButton {
  type = input<'button' | 'submit'>('button');
  variant = input('secondary');
  disabled = input(false);
  pressed = output<MouseEvent>();
}
@Component({
  selector: 'tf-badge',
  template: `<span class="badge" [attr.data-status]="stage()">{{
    labels[stage()] || stage()
  }}</span>`,
})
export class TfBadge {
  stage = input('');
  labels = labels;
}
@Component({
  selector: 'tf-avatar',
  template: `<span class="avatar" [attr.data-tone]="tone()" aria-hidden="true">{{
    initials()
  }}</span>`,
})
export class TfAvatar {
  name = input('');
  initials() {
    return this.name()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((n) => n[0])
      .join('')
      .toUpperCase();
  }
  tone() {
    return [...this.name()].reduce((h, c) => h + c.charCodeAt(0), 0) % 5;
  }
}
@Component({
  selector: 'tf-stat',
  imports: [Icon, TfTilt, DecimalPipe],
  template: `<article class="stat-card" tfTilt>
    <div class="stat-heading">
      <span>{{ label() }}</span
      ><tf-icon [name]="icon()" />
    </div>
    <div class="stat-value-row">
      <strong>{{ value() | number: '1.0-1' }}</strong
      ><ng-content />
    </div>
    <small>{{ detail() }}</small>
  </article>`,
})
export class TfStat {
  label = input('');
  value = input<number>(0);
  detail = input('');
  icon = input('chart');
}
@Component({ selector: 'tf-card', template: `<section class="panel"><ng-content /></section>` })
export class TfCard {}
@Component({
  selector: 'tf-empty-state',
  imports: [Icon],
  template: `<div class="empty">
    <tf-icon [name]="icon()" /><strong>{{ title() }}</strong>
    <p>{{ description() }}</p>
    <ng-content />
  </div>`,
})
export class TfEmptyState {
  title = input('');
  description = input('');
  icon = input('people');
}
@Component({
  selector: 'tf-skeleton',
  template: `<div class="skeleton-layout" aria-hidden="true">
    @if (
      [
        'login',
        'register',
        'forgot-password',
        'verify-email',
        'reset-password',
        'accept-invitation',
      ].includes(layout())
    ) {
      <div class="skeleton auth"></div>
    } @else if (layout() === 'careers') {
      <div class="skeleton landing"></div>
      <div class="skeleton heading"></div>
      <div class="skeleton table"></div>
    } @else {
      <div class="skeleton heading"></div>
      @if (layout() === 'dashboard') {
        <div class="skeleton tasks"></div>
        <div class="skeleton-stats">
          @for (n of [1, 2, 3, 4]; track n) {
            <div class="skeleton"></div>
          }
        </div>
        <div class="skeleton funnel-placeholder"></div>
      } @else {
        <div class="skeleton filters-placeholder"></div>
      }
      <div class="skeleton table"></div>
    }
  </div>`,
})
export class TfSkeleton {
  layout = input('dashboard');
}
@Component({
  selector: 'tf-page-header',
  template: `<header class="page-heading">
    <div>
      <span class="eyebrow">{{ eyebrow() }}</span>
      <h1>{{ title() }}</h1>
      <p class="muted">{{ description() }}</p>
    </div>
    <div class="actions"><ng-content /></div>
  </header>`,
})
export class TfPageHeader {
  title = input('');
  eyebrow = input('');
  description = input('');
}
@Component({ selector: 'tf-modal', template: `<div class="modal-backdrop"><ng-content /></div>` })
export class TfModal {}
export const UI = [
  ...DEPTH,
  TfButton,
  TfBadge,
  TfAvatar,
  TfStat,
  TfCard,
  TfEmptyState,
  TfSkeleton,
  TfPageHeader,
  TfModal,
];
