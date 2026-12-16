import { Component, DestroyRef, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { EventNotificationsService, InboxNotice } from '../../services/event-notifications.service';
import { apiErrorMessage } from '../../../../core/api/api-error';

@Component({
  imports: [RouterLink, DatePipe],
  styleUrl: './notifications.css',
  template: `
    <main>
      <h1>Avisos dos eventos</h1>
      <div class="controls">
        <label class="choice"><input type="checkbox" [disabled]="busy()" [checked]="onlyUnread"
          (change)="onlyUnread = !onlyUnread; load()" /> Somente não lidos</label>
        <button [disabled]="busy()" (click)="load()">Atualizar</button>
        @if (api.unread() || hasUnread()) {
          <button [disabled]="busy()" (click)="read()">Marcar todos como lidos</button>
        }
      </div>
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @for (row of rows(); track row.id) {
        <article [class.unread]="row.unread">
          <strong>{{ row.title }}</strong>
          <small>{{ row.sender_name }} · {{ row.sent_at | date:'dd/MM/yyyy HH:mm' }} {{ row.unread ? '· Não lido' : '' }}</small>
          <p>{{ row.message }}</p>
          <div class="controls">
            <a [routerLink]="['/eventos', row.event_id]">Ver evento</a>
            @if (row.unread) { <button [disabled]="busy()" (click)="read(row.id)">Marcar como lido</button> }
          </div>
        </article>
      } @empty { @if (!busy() && !error()) { <p>{{ onlyUnread ? 'Nenhum aviso não lido.' : 'Você ainda não recebeu avisos.' }}</p> } }
      @if (busy()) { <p role="status">Atualizando avisos…</p> }
      @if (cursor()) { <button [disabled]="busy()" (click)="load(true)">Carregar mais avisos</button> }
    </main>`
})
export class InboxComponent {
  readonly api = inject(EventNotificationsService);
  private readonly destroy = inject(DestroyRef);
  readonly rows = signal<InboxNotice[]>([]);
  readonly cursor = signal<string | undefined>(undefined);
  readonly error = signal('');
  readonly busy = signal(false);
  onlyUnread = false;
  hasUnread() { return this.rows().some(row => row.unread); }
  ngOnInit() { this.load(); }
  load(more = false) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    if (!more) { this.rows.set([]); this.cursor.set(undefined); }
    this.api.mine(this.onlyUnread, this.cursor()).pipe(takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false))).subscribe({
      next: page => {
        this.rows.update(rows => [...rows, ...page.content]);
        this.cursor.set(page.next_cursor ?? page.nextCursor);
      },
      error: e => this.error.set(apiErrorMessage(e, 'Não foi possível carregar seus avisos.')),
    });
  }
  read(id?: number) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.read(id).pipe(takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        this.api.unread.update(count => id ? Math.max(0, count - 1) : 0);
        this.rows.update(rows => rows.map(row => !id || row.id === id ? {...row, unread:false} : row)
          .filter(row => !this.onlyUnread || row.unread));
        if (!id && this.onlyUnread) this.cursor.set(undefined);
      },
      error: e => this.error.set(apiErrorMessage(e, 'Não foi possível atualizar a leitura.')),
    });
  }
}
