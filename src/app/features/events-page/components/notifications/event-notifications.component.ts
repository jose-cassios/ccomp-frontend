import { Component, DestroyRef, Input, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, catchError, finalize, switchMap } from 'rxjs';
import { EventNotificationsService, SentNotice, Delivery } from '../../services/event-notifications.service';
import { EventsService } from '../../services/events.service';
import { EventActivity, EventEnrollment } from '../../models/event.model';
import { apiErrorMessage } from '../../../../core/api/api-error';

@Component({
  selector: 'app-event-notifications',
  imports: [FormsModule, DatePipe],
  styleUrl: './notifications.css',
  templateUrl: './event-notifications.component.html',
})
export class EventNotificationsComponent {
  @Input({required:true}) eventId!: number;
  @Input() activities: EventActivity[] = [];
  private readonly api = inject(EventNotificationsService);
  private readonly events = inject(EventsService);
  private readonly destroy = inject(DestroyRef);
  readonly busy = signal(false);
  readonly sending = signal(false);
  hasDraft() { return !!(this.title.trim() || this.message.trim() || this.selected.size); }
  readonly error = signal('');
  readonly success = signal('');
  readonly sent = signal<SentNotice[]>([]);
  readonly delivery = signal<Delivery | null>(null);
  readonly people = signal<EventEnrollment[]>([]);
  readonly labels: Record<string,string> = {
    QUEUED:'Na fila', PROCESSING:'Em andamento', COMPLETED:'Concluído', COMPLETED_WITH_ERRORS:'Com falhas',
    EVENT:'Evento', ACTIVITY:'Atividade', SELECTED:'Seleção manual',
  };
  activity = 0;
  selectedOnly = false;
  title = '';
  message = '';
  search = '';
  searched = false;
  cursor?: string;
  peopleCursor?: string;
  readonly selected = new Map<string,string>();

  ngOnInit() { this.history(); }

  private run<T>(request: Observable<T>, done: (result: T) => void) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.success.set('');
    request.pipe(takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false))).subscribe({
      next: done,
      error: error => this.error.set(apiErrorMessage(error, 'Não foi possível concluir a operação. Tente novamente.')),

    });
  }

  resetRecipients() {
    this.people.set([]);
    this.peopleCursor = undefined;
    this.searched = false;
    this.selected.clear();
    this.search = '';
  }

  find(term: string, more = false) {
    if (!more) {
      this.search = term.trim();
      this.people.set([]);
      this.peopleCursor = undefined;
      this.searched = false;
    }
    const request = this.activity ? this.events.getActivityEnrollments(this.activity, this.peopleCursor, this.search)
      : this.events.getEnrollments(this.eventId, this.peopleCursor, 20, this.search);
    this.run(request, page => {
      this.searched = true;
      this.peopleCursor = page.next_cursor ?? undefined;
      const active = page.content.filter(row => row.user?.id && ['CONFIRMED','CHECKED_IN'].includes(row.status)
        && (!row.event_status || ['CONFIRMED','CHECKED_IN'].includes(row.event_status)));
      this.people.update(rows => [...rows, ...active]);
    });
  }

  send() {
    const title = this.title.trim(), message = this.message.trim();
    if (!title || !message || this.busy() || (this.selectedOnly && !this.selected.size)) return;
    const scope = this.activity ? this.activities.find(a => a.id === this.activity)?.title : 'este evento';
    if (!scope) return;
    const audience = this.selectedOnly ? this.selected.size + (this.selected.size === 1 ? ' pessoa selecionada' : ' pessoas selecionadas') : 'todos os inscritos ativos';
    if (!window.confirm('Enviar “' + title + '” pela plataforma e por e-mail para ' + audience + ' de ' + scope + '?')) return;
    this.sending.set(true);
    const request = this.api.send(this.eventId, {title, message}, this.activity, this.selectedOnly ? [...this.selected.keys()] : [])
      .pipe(finalize(() => this.sending.set(false)));
    this.submitAndRefresh(request, () => {
      this.title = this.message = '';
      this.resetRecipients();
      this.delivery.set(null);
      this.success.set('Aviso registrado. Consulte o andamento no histórico.');
    });
  }

  private submitAndRefresh(request: Observable<unknown>, submitted: () => void) {
    this.run(request.pipe(switchMap(() => {
      submitted();
      return this.api.sent(this.eventId).pipe(catchError(() => {
        this.error.set('Não foi possível atualizar o histórico. Use Atualizar histórico.');
        return EMPTY;
      }));
    })), page => {
      this.cursor = page.next_cursor ?? page.nextCursor;
      this.sent.set(page.content);
    });
  }

  history(more = false) {
    this.run(this.api.sent(this.eventId, more ? this.cursor : undefined), page => {
      this.cursor = page.next_cursor ?? page.nextCursor;
      this.sent.update(rows => more ? [...rows, ...page.content] : page.content);
      this.delivery.set(null);
    });
  }

  inspect(id: number) {
    this.run(this.api.delivery(this.eventId, id), status => this.delivery.set(status));
  }

  retry(id: number, kind: 'failed' | 'dispatch') {
    if (!window.confirm(kind === 'failed' ? 'Reenviar os e-mails que falharam?' : 'Tentar encaminhar novamente os envios pendentes?')) return;
    this.submitAndRefresh(this.api.retry(this.eventId, id, kind), () => {
      this.success.set('Nova tentativa solicitada.');
      this.delivery.set(null);
    });
  }
}
