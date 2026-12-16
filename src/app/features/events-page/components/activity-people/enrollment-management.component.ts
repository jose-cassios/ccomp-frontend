import { Component, DestroyRef, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { EventActivity, EventEnrollment } from '../../models/event.model';
import { EventsService } from '../../services/events.service';
import { apiErrorMessage } from '../../../../core/api/api-error';

@Component({
  selector: 'app-enrollment-management',
  imports: [DatePipe],
  template: `
    <details (toggle)="$any($event.target).open && load()">
      <summary>Gerenciar inscrição</summary>
      @if (loading()) { <p role="status">Consultando atividades…</p> }
      @if (activities(); as list) {
        <strong>Atividades com inscrição ativa</strong>
        @for (item of list; track item.id) {
          <p>{{ item.title }} · {{ item.start_date | date:'dd/MM HH:mm' }}</p>
        } @empty { <p>Nenhuma atividade.</p> }
      }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (row.status !== 'CONFIRMED') {
        <button [disabled]="busy()" (click)="change('CONFIRMED')">{{ row.status === 'CHECKED_IN' ? 'Desfazer presença' : 'Reativar inscrição' }}</button>
      }
      @if (row.status === 'CONFIRMED' || row.status === 'CHECKED_IN') {
        <button [disabled]="busy()" (click)="change('CANCELED')">Cancelar inscrição</button>
      }
      @if (row.status !== 'BANNED') { <button [disabled]="busy()" (click)="change('BANNED')">Bloquear inscrição</button> }
    </details>`,
  styles: `:host{display:block;font-size:.82rem;margin-top:.4rem}summary,button{cursor:pointer;color:var(--brand-700)}button{background:none;border:0;padding:.6rem .6rem .6rem 0;font:inherit}strong{display:block;margin-top:.6rem}p{margin:.4rem 0}[role=alert]{color:#a32e2e}`
})
export class EnrollmentManagementComponent {
  @Input({required:true}) eventId!: number;
  @Input({required:true}) row!: EventEnrollment;
  @Output() changed = new EventEmitter<void>();
  readonly activities = signal<EventActivity[] | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly loading = signal(false);
  private readonly api = inject(EventsService);
  private readonly destroy = inject(DestroyRef);

  load() {
    if (!this.row.user?.id || this.loading()) return;
    this.error.set('');
    this.loading.set(true);
    this.api.getParticipantActivities(this.eventId, this.row.user.id)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loading.set(false))).subscribe({
        next: rows => this.activities.set(rows),
        error: e => this.error.set(apiErrorMessage(e, 'Não foi possível consultar as atividades.')),
      });
  }

  change(status: 'CONFIRMED' | 'CANCELED' | 'BANNED') {
    const label = status === 'BANNED' ? 'Bloquear a inscrição' : status === 'CANCELED' ? 'Cancelar a inscrição'
      : this.row.status === 'CHECKED_IN' ? 'Desfazer a presença' : 'Reativar a inscrição';
    if (this.busy() || !window.confirm(label + ' de ' + this.row.user?.name + ' neste evento?')) return;
    this.busy.set(true);
    this.error.set('');
    this.api.changeEnrollmentStatus(this.eventId, this.row.id, status)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false))).subscribe({
        next: () => this.changed.emit(),
        error: e => this.error.set(apiErrorMessage(e, 'Não foi possível alterar a inscrição.')),
      });
  }
}
