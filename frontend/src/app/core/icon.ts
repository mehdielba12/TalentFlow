import { Component, input } from '@angular/core';
@Component({
  selector: 'tf-icon',
  host: { 'aria-hidden': 'true', class: 'tf-icon' },
  template: `<svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    focusable="false"
  >
    <path [attr.d]="paths[name()] || paths['arrow']" />
  </svg>`,
})
export class Icon {
  name = input('arrow');
  readonly paths: Record<string, string> = {
    info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 11v6 M12 7v1',
    pin: 'M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0 M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
    moon: 'M21 13a9 9 0 0 1-10-10 9 9 0 1 0 10 10',
    sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1 1 M18 18l1 1 M5 19l1-1 M18 6l1-1',
    dashboard: 'M3 3h7v7H3z M14 3h7v5h-7z M3 14h7v7H3z M14 12h7v9h-7z',
    briefcase: 'M8 7V4h8v3 M3 7h18v13H3z M3 12c5 3 13 3 18 0 M10 13h4v3h-4z',
    people:
      'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75',
    calendar: 'M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18 M7 14h2 M15 14h2 M7 18h2',
    chart: 'M4 3v18h17 M8 17v-5 M13 17V8 M18 17V5',
    bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
    settings:
      'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z',
    activity: 'M2 12h5l3-8 4 16 3-8h5',
    arrow: 'M5 12h14 M14 7l5 5-5 5',
    external: 'M14 3h7v7 M21 3l-9 9 M10 3H3v18h18v-7',
    check: 'M5 12l4 4L19 6',
    clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2',
    search: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M15 15l6 6',
    filter: 'M4 6h16 M7 12h10 M10 18h4',
    plus: 'M12 5v14 M5 12h14',
    file: 'M14 2H5v20h14V7z M14 2v5h5 M8 12h8 M8 16h6',
    shield: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z M8 12l3 3 5-6',
    mail: 'M3 5h18v14H3z M3 6l9 7 9-7',
    logout: 'M9 4H3v16h6 M9 12h12 M16 7l5 5-5 5',
    leaf: 'M20 3c-9-1-17 3-17 9a7 7 0 0 0 7 7c6 0 10-7 10-16z M4 20L16 8',
  };
}
