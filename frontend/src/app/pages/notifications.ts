import { Notification, NotificationPage } from '../core/models';
import { UI } from '../ui/components';
import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
@Component({
  selector: 'tf-notifications',
  imports: [...UI, CommonModule, Icon],
  styleUrls: ['../../styles/administration.css', '../../styles/administration-notifications.css'],
  template: `<div class="admin-page notifications-page">
    <tf-page-header
      title="Notifications"
      eyebrow="VOTRE ESPACE / ACTIVITÉ"
      description="Les messages et mises à jour qui méritent votre attention."
    >
      <button
        class="secondary"
        (click)="readAll()"
        [disabled]="s.busy() || loading() || !unreadCount()"
      >
        <tf-icon name="check" /> Tout marquer comme lu
      </button>
    </tf-page-header>
    <div class="notification-workspace">
      <aside class="notification-sidebar">
        <div class="notification-sidebar-icon"><tf-icon name="bell" /></div>
        <span class="admin-kicker">VOTRE BOÎTE DE RÉCEPTION</span>
        <h2>
          {{
            loading() || error()
              ? 'Votre activité, au même endroit.'
              : unreadCount()
                ? 'Du nouveau pour vous.'
                : 'Vous êtes à jour.'
          }}
        </h2>
        <p>
          {{
            unreadCount()
              ? 'Retrouvez les derniers événements liés à votre activité.'
              : 'Vos prochaines mises à jour apparaîtront dans cet espace.'
          }}
        </p>
        <nav aria-label="Filtres des notifications">
          <button (click)="filter(false)" [class.selected]="!unread" [attr.aria-pressed]="!unread">
            <tf-icon name="mail" /> Toutes <span>{{ totalCount() }}</span></button
          ><button (click)="filter(true)" [class.selected]="unread" [attr.aria-pressed]="unread">
            <tf-icon name="bell" /> Non lues <span>{{ unreadCount() }}</span>
          </button>
        </nav>
        <div class="notification-privacy">
          <tf-icon name="shield" />
          <p>Une boîte personnelle, liée à votre compte et à votre espace de travail.</p>
        </div>
      </aside>
      <section class="panel notification-inbox" aria-labelledby="notification-inbox-title">
        <div class="notification-inbox-heading">
          <div>
            <h2 id="notification-inbox-title">
              {{ unread ? 'Non lues uniquement' : 'Toutes les notifications' }}
            </h2>
            <p class="muted">{{ unread ? unreadCount() : totalCount() }} notification(s)</p>
          </div>
          <button class="text-button" (click)="load()" [disabled]="loading() || s.busy()">
            <tf-icon name="activity" /> Actualiser
          </button>
        </div>
        @if (loading()) {
          <p class="loading notification-loading" role="status">Chargement de vos notifications…</p>
        }
        @if (error()) {
          <p class="notice error notification-loading" role="alert">{{ error() }}</p>
        }
        <div class="notification-message-list" [attr.aria-busy]="loading()">
          @for (n of items(); track n.id) {
            <article class="notification-message" [class.unread]="!n.read_at">
              <div class="notification-message-icon">
                <tf-icon [name]="n.read_at ? 'mail' : 'bell'" />
              </div>
              <div class="notification-message-content">
                <div class="notification-subject">
                  <h3>{{ n.subject }}</h3>
                  @if (!n.read_at) {
                    <span class="notification-new">Non lue</span>
                  }
                </div>
                <p class="preserve-lines">{{ n.body }}</p>
                <div class="notification-message-footer">
                  <time class="muted" [attr.datetime]="n.created_at"
                    ><tf-icon name="clock" /> {{ n.created_at | date: 'dd/MM/yyyy HH:mm' }}</time
                  >
                  @if (!n.read_at) {
                    <button
                      class="text-button"
                      (click)="read(n.id)"
                      [disabled]="s.busy() || loading()"
                    >
                      <tf-icon name="check" /> Marquer comme lu
                    </button>
                  } @else {
                    <span class="notification-read-state"><tf-icon name="check" /> Lue</span>
                  }
                </div>
              </div>
            </article>
          } @empty {
            @if (!loading() && !error()) {
              <div class="notification-empty">
                <span class="notification-empty-icon"
                  ><tf-icon [name]="unread ? 'check' : 'bell'"
                /></span>
                <h3>{{ unread ? 'Vous êtes à jour.' : 'Tout est calme pour le moment.' }}</h3>
                <p>Vos prochains messages et mises à jour apparaîtront ici.</p>
                @if (unread && totalCount()) {
                  <button class="secondary" (click)="filter(false)">
                    Voir toutes les notifications
                  </button>
                }
              </div>
            }
          }
        </div>
        <div class="notification-pagination">
          <span>Page {{ page }} / {{ pages() }}</span>
          <div class="actions">
            <button
              class="secondary"
              [disabled]="page <= 1 || loading()"
              (click)="page = page - 1; load()"
            >
              Précédent</button
            ><button
              class="secondary"
              [disabled]="page >= pages() || loading()"
              (click)="page = page + 1; load()"
            >
              Suivant
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>`,
})
export class NotificationsPage {
  readonly s = inject(TalentFlowState);
  items = signal<Notification[]>([]);
  unreadCount = signal(0);
  totalCount = signal(0);
  loading = signal(false);
  error = signal('');
  private revision = 0;
  page = 1;
  unread = false;
  constructor() {
    void this.load();
  }
  pages() {
    return Math.max(1, Math.ceil((this.unread ? this.unreadCount() : this.totalCount()) / 20));
  }
  filter(unread: boolean) {
    this.unread = unread;
    this.page = 1;
    void this.load();
  }
  async load() {
    const revision = ++this.revision;
    this.loading.set(true);
    this.error.set('');
    this.s.error.set('');
    try {
      const r = await this.s.request<NotificationPage>(
        `/notifications?page=${this.page}&unread=${this.unread}`,
      );
      if (revision !== this.revision) return;
      this.items.set(r.items);
      this.unreadCount.set(r.counts.unread);
      this.totalCount.set(r.counts.total);
      const lastPage = this.pages();
      if (this.page > lastPage) {
        this.page = lastPage;
        await this.load();
      }
    } catch (e) {
      if (revision === this.revision) {
        this.error.set((e as Error).message);
        this.s.error.set(this.error());
      }
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }
  async read(id: string) {
    await this.s.action(async () => {
      await this.s.request('/notifications/' + id + '/read', 'POST', {});
      await this.load();
    });
  }
  async readAll() {
    await this.s.action(async () => {
      await this.s.request('/notifications/read-all', 'POST', {});
      await this.load();
    });
  }
}
