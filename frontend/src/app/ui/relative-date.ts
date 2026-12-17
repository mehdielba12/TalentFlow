import { Pipe, PipeTransform } from '@angular/core';
@Pipe({ name: 'relativeDate' })
export class RelativeDate implements PipeTransform {
  transform(value: string): string {
    const ms = Date.now() - Date.parse(value);
    if (ms < 0)
      return new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'short' }).format(
        new Date(value),
      );
    const minutes = Math.floor(ms / 60000);
    if (minutes < 1) return 'À l’instant';
    if (minutes < 60) return `il y a ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `il y a ${hours} h`;
    const days = Math.floor(hours / 24);
    return days < 30
      ? `il y a ${days} j`
      : new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'short' }).format(new Date(value));
  }
}
