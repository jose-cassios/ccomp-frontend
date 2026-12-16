import { Component, DestroyRef, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize, Observable } from 'rxjs';
import { EventsService } from '../../services/events.service';
import { CertificatesService } from '../../services/certificates.service';
import { ApiMessage, apiMessage } from '../../models/event.model';
import { apiErrorMessage } from '../../../../core/api/api-error';

@Component({
  selector: 'app-bulk-actions',
  template: `
    @if (!canceled && (activityId || finished)) {
      <details>
        <summary>Ações em lote</summary>
        <p>As ações valem para todos os inscritos elegíveis, mesmo com filtros aplicados.</p>
        @if (activityId) {
          <button type="button" [disabled]="busy() || disabled" (click)="run(true)">Confirmar todas as presenças</button>
        }
        @if (finished) {
          <button type="button" [disabled]="busy() || disabled" (click)="run(false)">Enviar certificados por e-mail</button>
        }
        @if (busy()) { <p role="status">Processando…</p> }
        @if (message()) { <p role="status">{{ message() }}</p> }
        @if (error()) { <p role="alert">{{ error() }}</p> }
      </details>
    }
  `,
  styles: `details{margin:1rem 0;font-size:.875rem}summary,button{cursor:pointer;color:var(--brand-700);font-weight:600}button{padding:.6rem .8rem;background:white;border:1px solid var(--border-primary);border-radius:.5rem;margin:.4rem .5rem 0 0}p{margin:.5rem 0;color:var(--text-secondary)}[role=alert]{color:#a32e2e}`
})
export class BulkActionsComponent {
  @Input({required:true}) eventId!: number;
  @Input() activityId?: number;
  @Input() finished = false;
  @Input() canceled = false;
  @Input() disabled = false;
  @Input() title = '';
  @Output() attended = new EventEmitter<void>();
  @Output() pending = new EventEmitter<boolean>();
  private readonly events = inject(EventsService);
  private readonly certificates = inject(CertificatesService);
  private readonly destroy = inject(DestroyRef);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly error = signal('');

  run(attendance: boolean) {
    if (this.busy() || this.disabled || this.canceled || (attendance ? !this.activityId : !this.finished)) return;
    const action = attendance
      ? 'Confirmar a presença de todos os inscritos ativos na atividade e registrar o check-in no evento?'
      : this.activityId
        ? 'Enviar certificados da atividade a todos com presença nela e check-in no evento?'
        : 'Enviar certificados gerais a todos os inscritos ativos com check-in no evento?';
    if (!window.confirm(this.title + '\n\n' + action + '\nOs filtros da lista serão ignorados.')) return;
    this.busy.set(true);
    this.pending.emit(true);
    this.message.set('');
    this.error.set('');
    const request: Observable<ApiMessage> = attendance ? this.events.markAllActivityAttendance(this.activityId!)
      : this.certificates.emailAllParticipants(this.eventId, this.activityId);
    request.pipe(takeUntilDestroyed(this.destroy), finalize(() => {
      this.busy.set(false);
      this.pending.emit(false);
    })).subscribe({
      next: response => {
        this.message.set(apiMessage(response, attendance ? 'Presenças registradas.' : 'Envio solicitado.'));
        if (attendance) this.attended.emit();
      },
      error: error => this.error.set(apiErrorMessage(error, 'Não foi possível concluir a operação.')),
    });
  }
}
