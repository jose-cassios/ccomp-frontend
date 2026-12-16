import { BulkActionsComponent } from '../../components/activity-people/bulk-actions.component';
import { EventNotificationsComponent } from '../../components/notifications/event-notifications.component';
import { EnrollmentManagementComponent } from '../../components/activity-people/enrollment-management.component';
import { EventInstructorProfile } from '../../services/activity-instructors.service';
import { EventMaterialsComponent } from '../../components/event-materials/event-materials.component';
import { ParticipantCertificateComponent } from '../../components/certificate-download/participant-certificate.component';
import { ActivityCapacityComponent } from '../../components/activity-people/activity-capacity.component';
import { EventRoleCertificatesComponent } from '../../components/certificate-download/event-role-certificates.component';
import { DEFAULT_EVENT_TIME_ZONE, eventTimestamp, eventLocalInput, isEventTimeZone } from '../../models/event-time';
import { DatePipe, Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, HostListener, ViewChild, computed, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, map, Observable, of, switchMap } from 'rxjs';
import { ADMINISTRATION_ROLES, CONTENT_MANAGEMENT_ROLES } from '../../../auth/config/auth.config';
import { AuthService } from '../../../auth/services/auth.service';
import { apiErrorMessage } from '../../../../core/api/api-error';
import { autoDismissFeedback } from '../../../../core/ui/feedback-auto-dismiss';
import { EventCoverDirective } from '../../components/event-cover.directive';
import {
  ActivityPayload,
  ACTIVITY_REGISTRATION_POLICY_OPTIONS,
  ActivityRegistrationPolicy,
  ActivityRegistrationPolicyOption,
  activityRegistrationPolicyLabel,
  activityRegistrationPolicyDescription,
  ApiMessage,
  CreateEventPayload,
  EVENT_ACTIVITY_TYPE_OPTIONS,
  EVENT_CATEGORY_OPTIONS,
  EVENT_FORMAT_OPTIONS,
  EventActivity,
  EventActivityType,
  EventCategory,
  EventDetails,
  EventEditor,
  EventEnrollment,
  EventFormat,
  EventRegistrationPolicy,
  UpdateEventPayload,
  eventActivityTypeLabel,
  eventActivityWeekdayLabel,
  eventExecutionStatusLabel,
  eventEditorStatusLabel,
  eventEnrollmentStateLabel,
  eventPublicationStatusLabel,
  eventFormatLabel,
  apiMessage,
  buildEventActivityDays,
} from '../../models/event.model';
import { EventsService } from '../../services/events.service';
import { ActivityInstructorsComponent } from '../../components/activity-people/activity-instructors.component';
import { EventCredentialsComponent } from '../../components/event-credentials/event-credentials.component';
import { ActivityPeopleComponent } from '../../components/activity-people/activity-people.component';
import { ActivityInstructorsService, InstructorInvitation } from '../../services/activity-instructors.service';
import { EventGuestManagerComponent } from '../../components/event-guest-manager/event-guest-manager.component';
import { EventGuest, EventGuestsService, GuestRole } from '../../services/event-guests.service';
import { InstructorRosterDraftService, InstructorRosterEntry } from '../../services/instructor-roster-draft.service';

type EditorOperation = 'idle' | 'loading' | 'saving' | 'publishing' | 'deleting' | 'activity' | 'editor';
type EventEditorStep = 'details' | 'presentation' | 'schedule' | 'team' | 'review';

const EDITOR_STEPS: ReadonlyArray<{ value: EventEditorStep; label: string; shortLabel: string }> = [
  { value: 'details', label: 'Informações', shortLabel: 'Info' },
  { value: 'presentation', label: 'Página do evento', shortLabel: 'Página' },
  { value: 'team', label: 'Inscritos, equipe e convidados', shortLabel: 'Pessoas' },
  { value: 'schedule', label: 'Programação', shortLabel: 'Agenda' },
  { value: 'review', label: 'Revisão', shortLabel: 'Revisão' },
];

@Component({
  selector: 'app-event-editor',
  standalone: true,
  imports: [BulkActionsComponent, EventNotificationsComponent, EnrollmentManagementComponent, EventMaterialsComponent, ParticipantCertificateComponent, EventCredentialsComponent, ActivityCapacityComponent, DatePipe, ReactiveFormsModule, RouterLink, ActivityPeopleComponent, EventCoverDirective, EventGuestManagerComponent],
  templateUrl: './event-editor.component.html',
  styleUrls: ['./event-editor.component.css', './event-activity-dialog.css', './event-editor-sections.css'],
})
export class EventEditorComponent implements OnInit {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  @ViewChild(EventNotificationsComponent) private notices?: EventNotificationsComponent;
  readonly expandedSections = signal<Record<string, boolean>>({ 'event-basics': true });
  readonly formatLabel = eventFormatLabel;
  sectionOpen(id: string): boolean { return !!this.expandedSections()[id]; }
  rememberSection(event: Event): void {
    const panel = event.target as HTMLDetailsElement;
    if (event.currentTarget !== panel || !panel.id) return;
    if (panel.open !== this.sectionOpen(panel.id)) this.expandedSections.update(state => ({ ...state, [panel.id]: panel.open }));
  }
  private expandSection(id: string): void {
    this.expandedSections.update(state => ({ ...state, [id]: true }));
    const panel = this.host.nativeElement.querySelector<HTMLDetailsElement>('#' + id);
    if (panel) panel.open = true;
  }
  private revealValidation(): void {
    let section: string;
    if (this.form.controls.address.invalid || this.form.controls.title.invalid || this.form.controls.category.invalid || this.form.controls.format.invalid) {
      this.activeStep.set('details'); section = 'event-basics';
    } else if (!this.hasValidDates() || this.form.controls.start_date.invalid || this.form.controls.end_date.invalid) {
      this.activeStep.set('details'); section = 'event-dates';
    } else if (this.eventCapacity.invalid || !this.hasValidEnrollmentDates()) {
      this.activeStep.set('details'); section = 'event-registration';
    } else if (this.certificateHours.invalid) {
      this.activeStep.set('presentation'); section = 'page-certificates';
    } else {
      this.activeStep.set('presentation'); section = this.presentationForm.controls.cover_image_url.invalid ? 'page-cover' : 'page-content';
    }
    this.expandSection(section);
    // Wait for a step change to render before focusing its previously collapsed control.
    setTimeout(() => {
      const panel = this.host.nativeElement.querySelector<HTMLElement>('#' + section);
      panel?.querySelector<HTMLElement>('.ng-invalid, input, textarea, select')?.focus();
    });
  }
  @ViewChild('activityDialog') private activityDialog?: ElementRef<HTMLDialogElement>;
  readonly activityDialogDay = signal<string | null>(null);
  readonly activityDialogEndDay = signal<string | null>(null);
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly eventsService = inject(EventsService);
  private readonly authService = inject(AuthService);
  private readonly instructorsService = inject(ActivityInstructorsService);
  private readonly guestsService = inject(EventGuestsService);
  private readonly rosterDraft = inject(InstructorRosterDraftService);
  readonly guestBusy = signal(false);
  readonly guestDirty = signal(false);

  readonly timeZone = this.fb.nonNullable.control(DEFAULT_EVENT_TIME_ZONE, control => isEventTimeZone(control.value) ? null : { timeZone: true });
  readonly form = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.minLength(4), Validators.maxLength(255)]],
    address: ['', Validators.maxLength(255)],
    category: this.fb.nonNullable.control<EventCategory>('ACADEMIC_EDUCATIONAL', Validators.required),
    format: this.fb.nonNullable.control<EventFormat>('IN_PERSON', Validators.required),
    start_date: ['', Validators.required],
    end_date: ['', Validators.required],
    enrollment_start_date: [''],
    enrollment_end_date: [''],
    enrollment_paused: false,
  });
  readonly presentationForm = this.fb.nonNullable.group({
    summary: ['', [Validators.minLength(4), Validators.maxLength(255)]],
    content: ['', [Validators.minLength(4), Validators.maxLength(5000)]],
    cover_image_url: ['', Validators.pattern(/^https?:\/\/.+/)],
  });
  readonly eventCapacity = this.fb.control<number | null>(null, [Validators.min(0), Validators.max(2147483647), Validators.pattern(/^\d+$/)]);
  readonly activityCapacity = this.fb.control<number | null>(null, [Validators.min(0), Validators.max(2147483647), Validators.pattern(/^\d+$/)]);
  readonly certificateHours = this.fb.group({
    workload_hours: this.fb.control<number | null>(null, [Validators.min(0)]),
    team_certificate_workload_hours: this.fb.control<number | null>(null, [Validators.min(0)]),
    instructor_certificate_workload_hours: this.fb.control<number | null>(null, [Validators.min(0)]),
    guest_certificate_workload_hours: this.fb.control<number | null>(null, [Validators.min(0)]),
  });
  readonly activityWorkload = this.fb.control<number | null>(null, [Validators.min(0)]);
  readonly activityForm = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(255)]],
    description: ['', Validators.maxLength(1000)],
    type: this.fb.nonNullable.control<EventActivityType>('LECTURE', Validators.required),
    location: ['', Validators.maxLength(255)],
    start_date: ['', Validators.required],
    end_date: ['', Validators.required],
    registration_policy: this.fb.nonNullable.control<ActivityRegistrationPolicy>('ACTIVITY_REGISTRANTS_ONLY', Validators.required),
  });
  readonly instructorForm = this.fb.nonNullable.group({
    email: ['', Validators.email], profileId: 0, role: 'INSTRUCTOR',
  });
  readonly profiles = signal<EventInstructorProfile[]>([]);
  readonly editingProfile = signal<EventInstructorProfile | null>(null);
  readonly profileForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(255)]],
    description: ['', Validators.maxLength(5000)],
    email: ['', [Validators.email, Validators.maxLength(255)]],
  });
  readonly profilesLoading = signal(false);
  readonly profileError = signal('');
  readonly profileMessage = signal('');

  loadProfiles() {
    const event = this.event();
    if (!event || !this.canManageActivities() || this.profilesLoading()) return;
    this.profilesLoading.set(true);
    this.profileError.set('');
    this.instructorsService.profiles(event.id).pipe(finalize(() => this.profilesLoading.set(false))).subscribe({
      next: rows => this.profiles.set(rows),
      error: e => this.profileError.set(apiErrorMessage(e, 'Não foi possível consultar os ministrantes.')),
    });
  }

  linkedToActivity(profile: EventInstructorProfile) {
    return profile.activities?.some(a => a.activity_id === this.editingActivityId() && a.status === 'CONFIRMED');
  }

  editProfile(profile: EventInstructorProfile | null) {
    this.editingProfile.set(profile);
    this.profileForm.reset({ name: profile?.name ?? '', description: profile?.description ?? '', email: '' });
    this.profileError.set('');
    this.profileMessage.set('');
  }

  saveProfile() {
    const event = this.event(), profile = this.editingProfile();
    this.profileForm.markAllAsTouched();
    if (!event || this.peopleBusy() || !this.canManageActivities() || this.profileForm.invalid) return;
    const {name, description, email} = this.profileForm.getRawValue();
    const request = profile
      ? this.instructorsService.updateProfile(event.id, profile.id, name.trim(), description.trim())
      : this.instructorsService.createProfile(event.id, name.trim(), description.trim(), email.trim());
    this.peopleBusy.set(true);
    this.profileError.set('');
    this.profileMessage.set('');
    request.pipe(finalize(() => this.peopleBusy.set(false))).subscribe({
      next: () => {
        this.editProfile(null);
        this.profileMessage.set('Perfil salvo. Selecione o ministrante na programação.');
        this.loadProfiles();
      },
      error: e => this.profileError.set(apiErrorMessage(e, 'Não foi possível salvar o perfil.')),
    });
  }

  manageProfile(profile: EventInstructorProfile, email?: string) {
    const event = this.event();
    if (!event || this.peopleBusy() || !this.canManageActivities()) return;
    if (email !== undefined && !email.trim()) return;
    if (!window.confirm(email ? 'Vincular ' + email + ' ao perfil de ' + profile.name + '?'
      : 'Excluir ' + profile.name + ' e todos os vínculos com atividades deste evento?')) return;
    const request: Observable<unknown> = email
      ? this.instructorsService.linkProfileAccount(event.id, profile.id, email.trim())
      : this.instructorsService.deleteProfile(event.id, profile.id);
    this.peopleBusy.set(true);
    this.profileError.set('');
    this.profileMessage.set('');
    request.pipe(finalize(() => this.peopleBusy.set(false))).subscribe({
      next: () => {
        if (!email && this.editingProfile()?.id === profile.id) this.editProfile(null);
        if (!email && this.instructorForm.controls.profileId.value === profile.id) this.instructorForm.controls.profileId.reset();
        this.profileMessage.set(email ? 'Conta vinculada.' : 'Perfil excluído.');
        this.loadProfiles();
      },
      error: e => this.profileError.set(apiErrorMessage(e, 'Não foi possível alterar o perfil.')),
    });
  }
  readonly rosterForm = this.fb.nonNullable.group({ name: ['', Validators.maxLength(255)], email: ['', [Validators.required, Validators.email]] });
  readonly instructorRoster = signal<InstructorRosterEntry[]>([]);
  readonly rosterMessage = signal('');
  readonly resumeActivity = signal(false);
  readonly activityGuestId = this.fb.nonNullable.control(0);
  readonly activityGuestRole = this.fb.nonNullable.control<GuestRole>('PRESENTER');
  readonly guestOptions = signal<EventGuest[]>([]);
  readonly guestOptionsCursor = signal<string | null>(null);
  readonly guestOptionsLoading = signal(false);
  readonly linkedGuests = signal<EventGuest[]>([]);
  readonly linkedGuestsCursor = signal<string | null>(null);
  readonly instructorInvitations = signal<InstructorInvitation[]>([]);
  readonly peopleBusy = signal(false);
  readonly peopleMessage = signal('');
  readonly peopleError = signal('');
  readonly instructorStatus: Record<string, string> = {
    SENT: 'Aguardando aceite', ACCEPTED: 'Aceito', REJECTED: 'Recusado', CANCELED: 'Cancelado', EXPIRED: 'Expirado',
  };
  addRosterInstructor(): void {
    if (!this.event() || !this.canManageActivities() || this.isBusy()) return;
    this.rosterForm.markAllAsTouched();
    if (this.rosterForm.invalid) return;
    const email = this.rosterForm.controls.email.value.trim().toLowerCase();
    if (this.instructorRoster().some(row => row.email.toLowerCase() === email)) {
      this.rosterMessage.set('Este email já está na lista de ministrantes.'); return;
    }
    this.instructorRoster.update(rows => [...rows, { email, name: this.rosterForm.controls.name.value.trim() }]);
    const stored = this.persistRoster();
    this.rosterForm.reset();
    this.rosterMessage.set(stored
      ? 'Ministrante incluído na lista de preparação deste navegador. Selecione-o na atividade para enviar o convite.'
      : 'Ministrante preparado nesta tela. O navegador não permitiu guardar a lista para recarregamentos.');
  }
  removeRosterInstructor(email: string): void {
    if (this.isBusy() || !this.canManageActivities()) return;
    this.instructorRoster.update(rows => rows.filter(row => row.email !== email));
    this.persistRoster();
    this.rosterMessage.set('Removido da lista de preparação. Convites e vínculos existentes nas atividades continuam válidos.');
  }
  private persistRoster(): boolean {
    const event = this.event();
    return !!event && this.rosterDraft.save(event.id, this.authService.currentUserState()?.id ?? '', this.instructorRoster());
  }
  private mergeRosterInvitations(invitations: InstructorInvitation[]): void {
    const byEmail = new Map(this.instructorRoster().map(row => [row.email.toLowerCase(), row]));
    invitations.filter(row => ['SENT', 'ACCEPTED'].includes(row.status)).forEach(row => {
      const email = row.email.trim().toLowerCase();
      if (email && !byEmail.has(email)) byEmail.set(email, { name: '', email });
    });
    this.instructorRoster.set([...byEmail.values()]); this.persistRoster();
  }
  private loadRosterFromInvitations(): void {
    if (!this.canManageActivities() || !this.activities().length) return;
    forkJoin(this.activities().map(activity => this.instructorsService.invitations(activity.id).pipe(
      catchError(() => { this.rosterMessage.set('Alguns convites existentes não puderam ser consultados. A lista preparada foi mantida.'); return of([]); }),
    ))).subscribe(pages => this.mergeRosterInvitations(pages.flat()));
  }
  private leavePeopleStep(): boolean {
    if (this.activeStep() !== 'team') return true;
    if (this.notices?.sending()) {
      this.errorMessage.set('Aguarde o envio do aviso antes de mudar de etapa.');
      return false;
    }
    if ((this.notices?.hasDraft() || this.guestDirty() || this.profileForm.dirty || this.rosterForm.dirty) && typeof window !== 'undefined'
      && !window.confirm('Há alterações ou avisos não enviados. Deseja descartá-los e sair desta etapa?')) return false;
    this.guestDirty.set(false); this.editProfile(null); this.rosterForm.reset(); return true;
  }
  addMorePeople(target: 'guests' | 'instructors' = 'guests'): void {
    if (this.isBusy() || this.peopleBusy() || this.guestBusy()) return;
    this.resumeActivity.set(true);
    this.activityDialog?.nativeElement.close();
    this.expandSection('team-' + target);
    this.advanceTo('team');
  }
  loadGuestOptions(more = false): void {
    if (!more) this.loadProfiles();
    const event = this.event();
    if (!event || this.guestOptionsLoading() || (more && !this.guestOptionsCursor())) return;
    this.guestOptionsLoading.set(true);
    this.guestsService.guests(event.id, more ? this.guestOptionsCursor()! : undefined)
      .pipe(finalize(() => this.guestOptionsLoading.set(false))).subscribe({
        next: page => { this.guestOptions.update(rows => more ? [...rows, ...page.content] : page.content); this.guestOptionsCursor.set(page.next_cursor); },
        error: e => this.peopleError.set(apiErrorMessage(e, 'Não foi possível carregar os convidados cadastrados.')),
      });
  }
  loadLinkedGuests(more = false): void {
    const event = this.event(), activityId = this.editingActivityId();
    if (!event || !activityId || (more && !this.linkedGuestsCursor())) return;
    this.guestsService.guests(event.id, more ? this.linkedGuestsCursor()! : undefined, activityId).subscribe({
      next: page => {
        if (this.editingActivityId() !== activityId) return;
        this.linkedGuests.update(rows => more ? [...rows, ...page.content] : page.content); this.linkedGuestsCursor.set(page.next_cursor);
      },
      error: e => this.peopleError.set(apiErrorMessage(e, 'Não foi possível consultar os convidados desta atividade.')),
    });
  }
  private saveActivityPeople(activity: EventActivity, keepOpen: boolean): void {
    const event = this.event()!;
    const guestId = this.activityGuestId.value;
    const email = this.instructorForm.controls.email.value;
    const tasks: Observable<boolean>[] = [];
    const failures: string[] = [];
    if (guestId) tasks.push(this.guestsService.associate(event.id, guestId, activity.id, this.activityGuestRole.value).pipe(
      map(() => { this.activityGuestId.reset(); return true; }),
      catchError(error => { failures.push(apiErrorMessage(error, 'Falha ao vincular convidado.')); return of(false); }),
    ));
    const {profileId, role} = this.instructorForm.getRawValue();
    if (profileId) tasks.push(this.instructorsService.assignProfile(event.id, profileId, activity.id, role).pipe(
      map(() => { this.instructorForm.controls.profileId.reset(); this.loadProfiles(); return true; }),
      catchError(error => { failures.push(apiErrorMessage(error, 'Falha ao vincular o ministrante.')); return of(false); }),
    ));
    if (email && !this.hasInstructorInvitation(email)) tasks.push(this.instructorsService.invite(activity.id, email).pipe(
      map(() => { this.instructorForm.controls.email.reset(); return true; }),
      catchError(error => { failures.push(apiErrorMessage(error, 'Falha ao convidar ministrante.')); return of(false); }),
    ));
    this.peopleBusy.set(tasks.length > 0);
    (tasks.length ? forkJoin(tasks) : of([])).pipe(finalize(() => this.peopleBusy.set(false))).subscribe(() => {
      if (failures.length) {
        this.peopleError.set('A atividade foi salva. ' + failures.join(' '));
        this.loadLinkedGuests(); this.loadInstructorInvitations(activity.id);
        return;
      }
      if (keepOpen) {
        this.peopleMessage.set('Atividade e participações selecionadas salvas. Você pode vincular mais pessoas cadastradas.');
        this.loadLinkedGuests(); this.loadInstructorInvitations(activity.id);
        return;
      }
      this.resetActivityForm(); this.editingActivityId.set(null);
      this.activityDialog?.nativeElement.close(); this.activityDialogDay.set(null); this.activityDialogEndDay.set(null);
      this.loadActivities(event.id);
    });
  }
  readonly eventAttendanceBusyId = signal<number | null>(null);
  readonly incrementRevision = (value: number) => value + 1;
  readonly activityEnrollmentRevision = signal(0);
  markEventAttendance(enrollment: EventEnrollment): void {
    const event = this.event();
    if (!event || !this.canViewEnrollments() || this.eventAttendanceBusyId() !== null || enrollment.status !== 'CONFIRMED') return;
    if (!window.confirm('Confirmar a presença de ' + (enrollment.user?.name || 'participante') + ' no evento?')) return;
    this.eventAttendanceBusyId.set(enrollment.id); this.errorMessage.set(null); this.successMessage.set(null);
    this.eventsService.markEventAttendance(event.id, enrollment.id).pipe(finalize(() => this.eventAttendanceBusyId.set(null))).subscribe({
      next: response => {
        if (this.appliedStatus()) this.loadEnrollments(event.id);
        else this.enrollments.update(rows => rows.map(row => row.id === enrollment.id ? { ...row, status: 'CHECKED_IN' } : row));
        this.successMessage.set(apiMessage(response, 'Presença confirmada no evento.'));
      },
      error: error => this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível confirmar a presença.')),
    });
  }
  readonly canAddEnrollment = computed(() => this.authService.hasAnyRole(['ADM', 'MODERATOR']));
  cancelInstructorInvitation(invitation: InstructorInvitation): void {
    if (!this.canManageActivities() || this.isBusy() || this.peopleBusy() || this.guestBusy()) return;
    this.peopleBusy.set(true); this.peopleError.set(''); this.peopleMessage.set('');
    this.instructorsService.cancel(invitation.id).pipe(finalize(() => this.peopleBusy.set(false))).subscribe({
      next: () => { this.peopleMessage.set('Convite cancelado.'); this.loadInstructorInvitations(this.editingActivityId()!); },
      error: error => this.peopleError.set(apiErrorMessage(error, 'Não foi possível cancelar o convite.')),
    });
  }
  hasInstructorInvitation(email: string): boolean {
    return this.instructorInvitations().some(row => row.email.toLowerCase() === email.toLowerCase() && ['SENT', 'ACCEPTED'].includes(row.status));
  }
  loadInstructorInvitations(id: number): void {
    this.instructorsService.invitations(id).subscribe({
      next: rows => { if (this.editingActivityId() === id) { this.instructorInvitations.set(rows); this.mergeRosterInvitations(rows); } },
      error: () => { if (this.editingActivityId() === id) this.peopleError.set('Não foi possível consultar os convites de ministrantes.'); },
    });
  }
  readonly editorForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });

  readonly event = signal<EventDetails | null>(null);
  readonly editingExisting = signal(false);
  readonly creationFlow = signal(true);
  readonly creationCompleted = signal(false);
  readonly activeStep = signal<EventEditorStep>('details');
  readonly lastUnlockedStep = signal(0);
  readonly activities = signal<EventActivity[]>([]);
  readonly editingActivityId = signal<number | null>(null);
  readonly activitiesLoading = signal(false);
  readonly activitiesError = signal<string | null>(null);
  readonly activeActivityDay = signal<string | null>(null);
  readonly editors = signal<EventEditor[]>([]);
  readonly editorAccessResolved = signal(false);
  readonly enrollments = signal<EventEnrollment[]>([]);
  readonly enrollmentsNextCursor = signal<string | null>(null);
  readonly enrollmentSearchTerm = signal('');
  readonly enrollmentFilter = this.fb.nonNullable.control<EventEnrollment['status'] | ''>('');
  readonly appliedStatus = signal<EventEnrollment['status'] | undefined>(undefined);
  readonly enrollmentStates: EventEnrollment['status'][] = ['CONFIRMED', 'CHECKED_IN', 'CANCELED', 'BANNED'];
  readonly enrollmentsLoading = signal(false);
  readonly enrollmentsError = signal<string | null>(null);
  readonly ownedEventIds = signal<ReadonlySet<number>>(new Set());
  readonly editableEventIds = signal<ReadonlySet<number>>(new Set());
  readonly operation = signal<EditorOperation>('idle');
  readonly uploadingCover = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);
  private readonly feedbackAutoDismiss = autoDismissFeedback(
    this.errorMessage,
    this.successMessage,
    () => this.dismissFeedback(),
  );
  readonly hasUnsavedChanges = signal(false);
  readonly categories = EVENT_CATEGORY_OPTIONS;
  readonly formats = EVENT_FORMAT_OPTIONS;
  readonly activityTypes = EVENT_ACTIVITY_TYPE_OPTIONS;
  readonly activityRegistrationPolicies = ACTIVITY_REGISTRATION_POLICY_OPTIONS;
  readonly eventRegistrationPolicy = signal<EventRegistrationPolicy>('REGISTRATION_REQUIRED');
  readonly eventRegistrationOptions: ReadonlyArray<{
    value: EventRegistrationPolicy;
    label: string;
    description: string;
  }> = [
    {
      value: 'REGISTRATION_REQUIRED',
      label: 'Inscrição obrigatória',
      description: 'A pessoa precisa se inscrever no evento durante o período definido abaixo.',
    },
    {
      value: 'OPEN_ACCESS',
      label: 'Acesso livre, sem inscrição',
      description: 'O evento serve para divulgação e participação livre. A página só fica pública após a publicação.',
    },
  ];
  readonly eventRegistrationRequired = computed(() => this.eventRegistrationPolicy() === 'REGISTRATION_REQUIRED');
  readonly activityPolicyLabel = activityRegistrationPolicyLabel;
  readonly activityPolicyDescription = activityRegistrationPolicyDescription;
  readonly activityPolicyMenuOpen = signal(false);
  private readonly activityPolicyValue = toSignal(this.activityForm.controls.registration_policy.valueChanges, {
    initialValue: this.activityForm.controls.registration_policy.value,
  });
  readonly selectedActivityPolicy = computed(() => this.activityRegistrationPolicies.find(
    (policy) => policy.value === this.activityPolicyValue(),
  ) ?? this.activityRegistrationPolicies[1]);
  readonly steps = EDITOR_STEPS;
  readonly isBusy = computed(() => this.operation() !== 'idle');
  readonly isAdmin = computed(() => this.authService.hasAnyRole(ADMINISTRATION_ROLES));
  readonly isOwner = computed(() => {
    const currentEvent = this.event();
    const currentUserId = this.authService.currentUserState()?.id;
    return (currentEvent !== null && this.ownedEventIds().has(currentEvent.id))
      || Boolean(currentEvent?.owner_id && currentUserId && currentEvent.owner_id === currentUserId);
  });
  readonly isAssignedEditor = computed(() => {
    const currentEvent = this.event();
    const currentUserId = this.authService.currentUserState()?.id;
    return Boolean(currentEvent && this.editableEventIds().has(currentEvent.id))
      || Boolean(currentUserId && this.editors().some((editor) =>
        editor.active && editor.user_id === currentUserId,
      ));
  });
  readonly canEditEvent = computed(() => this.authService.hasAnyRole(['ADM', 'MODERATOR']) || this.isOwner() || this.isAssignedEditor());
  readonly canDelete = computed(() => this.isAdmin() || this.isOwner());
  readonly canPublish = computed(() => {
    const currentEvent = this.event();
    return Boolean(
      currentEvent
      && currentEvent.status !== 'PUBLISHED'
      && (this.isAdmin() || this.isOwner() || this.isAssignedEditor()),
    );
  });
  readonly canManageActivities = this.canEditEvent;
  readonly activitySchedule = computed(() => buildEventActivityDays(
    this.event()?.start_date, this.event()?.end_date, this.activities(),
  ).map((day) => ({ ...day, count: day.slots.reduce((total, slot) => total + slot.activities.length, 0) })));
  readonly visibleActivityDay = computed(() => {
    const schedule = this.activitySchedule();
    return schedule.find((day) => day.key === this.activeActivityDay()) ?? schedule[0] ?? null;
  });
  readonly conflictPolicy = this.fb.nonNullable.control<'PREVENT' | 'ALLOW'>('PREVENT');

  saveConflictPolicy(): void {
    const event = this.event();
    const policy = this.conflictPolicy.value;
    if (!event || this.isBusy()) return;
    this.operation.set('saving'); this.errorMessage.set(null);
    this.eventsService.update(event.id, { schedule_conflict_policy: policy }).pipe(
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: () => this.successMessage.set('Regra de conflito atualizada.'),
      error: (error: unknown) => this.errorMessage.set(apiErrorMessage(error, 'Não foi possível atualizar a regra de conflito.')),
    });
  }

  selectEventRegistrationPolicy(policy: EventRegistrationPolicy): void {
    if (policy === this.eventRegistrationPolicy()) return;

    const event = this.event();
    const persistedEnrollmentWindow = Boolean(event?.enrollment_start_date || event?.enrollment_end_date);
    if (policy === 'OPEN_ACCESS' && this.editingExisting() && persistedEnrollmentWindow) {
      this.errorMessage.set(
        'O período de inscrições já foi salvo e não pode ser removido. Você ainda pode alterar as datas ou pausar as inscrições.',
      );
      return;
    }

    this.eventRegistrationPolicy.set(policy);
    if (policy === 'OPEN_ACCESS') {
      if (!event) this.eventCapacity.reset();
      this.form.patchValue({
        enrollment_start_date: '',
        enrollment_end_date: '',
        enrollment_paused: false,
      });
    }
    this.hasUnsavedChanges.set(true);
    this.errorMessage.set(null);
  }
  readonly canManageTeam = computed(() => this.isOwner());
  readonly canViewEnrollments = computed(() => !!this.event() && this.canEditEvent());
  readonly showOperationFeedback = computed(() =>
    this.operation() === 'loading' || this.operation() === 'deleting',
  );
  readonly isStepAvailable = (step: EventEditorStep): boolean =>
    !this.creationFlow() || this.stepIndex(step) <= this.lastUnlockedStep();
  readonly isStepComplete = (step: EventEditorStep): boolean => {
    if (!this.creationFlow() && this.event()) return step !== this.activeStep();
    return this.creationCompleted() || this.stepIndex(step) < this.lastUnlockedStep();
  };
  readonly isCreationComplete = computed(() => this.creationFlow() && this.creationCompleted());
  readonly enrollmentStateLabel = eventEnrollmentStateLabel;
  readonly publicationStatusLabel = eventPublicationStatusLabel;
  readonly executionStatusLabel = eventExecutionStatusLabel;
  readonly editorStatusLabel = eventEditorStatusLabel;
  readonly activityTypeLabel = eventActivityTypeLabel;
  readonly activityWeekdayLabel = eventActivityWeekdayLabel;
  readonly operationLabel = computed(() => {
    switch (this.operation()) {
      case 'loading': return 'Carregando evento...';
      case 'saving': return 'Salvando informações do evento...';
      case 'publishing': return 'Publicando evento...';
      case 'deleting': return 'Excluindo evento...';
      case 'activity': return 'Atualizando programação...';
      case 'editor': return 'Atualizando equipe...';
      default: return '';
    }
  });

  constructor() {
    const registerChanges = () => {
      this.hasUnsavedChanges.set(true);
      this.successMessage.set(null);
    };
    this.certificateHours.valueChanges.pipe(takeUntilDestroyed()).subscribe(registerChanges);
    this.eventCapacity.valueChanges.pipe(takeUntilDestroyed()).subscribe(registerChanges);
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(registerChanges);
    this.presentationForm.valueChanges.pipe(takeUntilDestroyed()).subscribe(registerChanges);
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) return;

    this.editingExisting.set(true);
    this.creationFlow.set(false);
    this.lastUnlockedStep.set(this.steps.length - 1);
    if (!/^\d+$/.test(id)) {
      this.errorMessage.set('O identificador do evento é inválido.');
      return;
    }
    this.loadEvent(id);
  }

  save(): void {
    if (this.isBusy()) return;
    if (this.form.invalid || this.certificateHours.invalid || this.eventCapacity.invalid || !this.hasValidDates() || !this.hasValidEnrollmentDates()) {
      this.form.markAllAsTouched(); this.certificateHours.markAllAsTouched();
      this.eventCapacity.markAsTouched();
      this.revealValidation();
      this.errorMessage.set('Revise os campos obrigatórios, as datas do evento e o período de inscrições.');
      return;
    }

    const value = this.form.getRawValue();
    const currentEvent = this.event();
    if (this.editingExisting() && !currentEvent) return;

    this.operation.set('saving');
    this.errorMessage.set(null);
    this.successMessage.set(null);
    const request: Observable<EventDetails> = currentEvent
      ? this.eventsService.update(currentEvent.id, this.buildBasicUpdatePayload())
      : this.eventsService.create({
          ...(this.eventCapacity.value !== null ? { max_capacity: this.eventCapacity.value } : {}),
          title: value.title,
          category: value.category,
          format: value.format,
          start_date: value.start_date,
          end_date: value.end_date,
        } satisfies CreateEventPayload).pipe(
          switchMap((createdEvent) => {
            // Preserve the created ID if saving enrollment settings fails: retry must not duplicate it.
            this.event.set(createdEvent); this.eventCapacity.markAsPristine();
            this.ownedEventIds.update(ids => new Set(ids).add(createdEvent.id));
            this.editorAccessResolved.set(true); this.editingExisting.set(true);
            this.location.replaceState(`/eventos/${createdEvent.id}/editar`);
            return this.hasEnrollmentSettings() || !!value.address.trim()
              ? this.eventsService.update(createdEvent.id, this.buildBasicUpdatePayload()).pipe(map(saved => ({ ...saved, max_capacity: saved.max_capacity !== undefined ? saved.max_capacity : createdEvent.max_capacity })))
              : of(createdEvent);
          }),
        );

    request.pipe(finalize(() => this.operation.set('idle'))).subscribe({
      next: (savedEvent) => {
        this.applyEvent(savedEvent, this.presentationForm.getRawValue());

        if (!currentEvent) {
          this.ownedEventIds.update((ids) => new Set(ids).add(savedEvent.id));
          // This event has just been created by the authenticated user. There is no
          // editor-list request in this transition, so resolve the edit access here
          // instead of leaving the next step in its loading state.
          this.editorAccessResolved.set(true);
          this.editingExisting.set(true);
          this.location.replaceState(`/eventos/${savedEvent.id}/editar`);
          this.advanceTo('presentation');
          return;
        }

        this.advanceTo('presentation');
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível salvar o evento.'));
      },
    });
  }

  savePresentation(): void {
    const currentEvent = this.event();
    if (!currentEvent || this.isBusy()) return;
    if (
      this.form.invalid
      || this.certificateHours.invalid || this.eventCapacity.invalid
      || this.presentationForm.invalid
      || !this.hasValidDates()
      || !this.hasValidEnrollmentDates()
    ) {
      this.form.markAllAsTouched(); this.certificateHours.markAllAsTouched(); this.eventCapacity.markAsTouched();
      this.presentationForm.markAllAsTouched();
      this.revealValidation();
      this.errorMessage.set('Revise as informações e as datas de inscrição antes de continuar.');
      return;
    }

    this.operation.set('saving');
    this.errorMessage.set(null);
    this.successMessage.set(null);
    const presentation = this.presentationForm.getRawValue();
    this.eventsService.update(currentEvent.id, this.buildCompleteUpdatePayload()).pipe(
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: (savedEvent) => {
        this.applyEvent(savedEvent, presentation);
        this.advanceTo('team');
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível atualizar a página do evento.'));
      },
    });
  }

  selectStep(step: EventEditorStep): void {
    if (step === this.activeStep()) return;
    if (step === 'schedule' && this.resumeActivity()) { this.continueFromTeam(); return; }
    if (this.isBusy() || this.peopleBusy() || this.guestBusy()) return;
    if (!this.isStepAvailable(step)) {
      this.errorMessage.set('Avance pelas etapas para continuar a criação do evento.');
      return;
    }

    if (step === 'team' && !this.canEditEvent()) {
      this.errorMessage.set('Apenas o responsável pelo evento pode gerenciar a equipe.');
      return;
    }

    if (!this.leavePeopleStep()) return;
    this.activeStep.set(step);
    if (step === 'team' && this.event()) {
      if (this.canViewEnrollments()) this.loadEnrollments(this.event()!.id);
      this.loadProfiles();
      this.loadRosterFromInvitations();
    }
  }

  continueFromSchedule(): void {
    if (!this.event() || this.isBusy()) return;
    this.errorMessage.set(null);
    this.advanceTo('review');
  }

  continueFromTeam(): void {
    if (!this.event() || this.isBusy() || this.peopleBusy() || this.guestBusy() || !this.leavePeopleStep()) return;
    this.errorMessage.set(null);
    this.advanceTo('schedule');
    if (this.resumeActivity()) {
      this.resumeActivity.set(false);
      this.loadGuestOptions();
      this.activityDialog?.nativeElement.showModal();
    }
  }

  completeCreation(): void {
    const currentEvent = this.event();
    if (!currentEvent || this.isBusy()) return;
    if (
      this.form.invalid
      || this.certificateHours.invalid || this.eventCapacity.invalid
      || this.presentationForm.invalid
      || !this.hasValidDates()
      || !this.hasValidEnrollmentDates()
    ) {
      this.form.markAllAsTouched(); this.certificateHours.markAllAsTouched(); this.eventCapacity.markAsTouched();
      this.presentationForm.markAllAsTouched();
      this.revealValidation();
      this.errorMessage.set('Revise as informações do evento antes de concluir.');
      return;
    }

    this.operation.set('saving');
    this.errorMessage.set(null);
    this.successMessage.set(null);
    const presentation = this.presentationForm.getRawValue();
    this.eventsService.update(currentEvent.id, this.buildCompleteUpdatePayload()).pipe(
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: (savedEvent) => {
        this.applyEvent(savedEvent, presentation);
        if (this.creationFlow() && !this.creationCompleted()) {
          this.creationCompleted.set(true);
          const message = savedEvent.status === 'PUBLISHED'
            ? 'Criação concluída. O evento já foi publicado anteriormente.'
            : 'Evento criado! Ele permanece como rascunho até você clicar em Publicar evento.';
          this.successMessage.set(message);
          void this.router.navigate(['/eventos', savedEvent.id], { state: { eventFeedback: message } });
        } else this.successMessage.set('Alterações do evento salvas com sucesso.');
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível concluir o evento.'));
      },
    });
  }

  publish(): void {
    const currentEvent = this.event();
    if (!currentEvent || !this.canPublish() || this.isBusy()) return;
    if (
      this.form.invalid
      || this.certificateHours.invalid || this.eventCapacity.invalid
      || this.presentationForm.invalid
      || !this.hasValidDates()
      || !this.hasValidEnrollmentDates()
    ) {
      this.form.markAllAsTouched(); this.certificateHours.markAllAsTouched(); this.eventCapacity.markAsTouched();
      this.presentationForm.markAllAsTouched();
      this.revealValidation();
      this.errorMessage.set('Revise as informações do evento antes de publicar.');
      return;
    }

    this.operation.set('publishing');
    this.errorMessage.set(null);
    this.successMessage.set(null);
    const presentation = this.presentationForm.getRawValue();
    this.eventsService.update(currentEvent.id, this.buildCompleteUpdatePayload()).pipe(
      switchMap((savedEvent) => {
        this.applyEvent(savedEvent, presentation);
        return this.eventsService.publish(savedEvent.id);
      }),
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: (publishedEvent) => {
        this.applyEvent(publishedEvent, presentation);
        if (publishedEvent.status !== 'PUBLISHED') {
          this.errorMessage.set('O evento foi salvo, mas a API não confirmou a publicação. Ele permanece como rascunho.');
          return;
        }

        const shouldOpenPublicPage = this.creationFlow() && !this.creationCompleted();
        this.creationCompleted.set(true);
        const message = 'Evento publicado com sucesso! A página já está disponível para o público.';
        this.successMessage.set(message);
        if (shouldOpenPublicPage) {
          void this.router.navigate(['/eventos', publishedEvent.id], {
            state: { eventFeedback: message },
          });
        }
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'O evento foi salvo, mas não foi possível publicá-lo.'));
      },
    });
  }

  deleteEvent(): void {
    const currentEvent = this.event();
    if (!currentEvent || !this.canDelete() || this.isBusy()) return;
    if (typeof window !== 'undefined' && !window.confirm(`Excluir o evento “${currentEvent.title}”?`)) return;

    this.operation.set('deleting');
    this.errorMessage.set(null);
    this.eventsService.deleteEvent(currentEvent.id).pipe(
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: () => {
        this.hasUnsavedChanges.set(false);
        void this.router.navigate(['/eventos']);
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível excluir o evento.'));
      },
    });
  }

  saveActivity(keepOpen = false): void {
    const currentEvent = this.event();
    if (!currentEvent || this.isBusy() || this.peopleBusy() || this.guestBusy()) return;
    if (!this.canManageActivities()) {
      this.errorMessage.set('Você não tem permissão para alterar a programação deste evento.');
      return;
    }
    if (this.activityForm.invalid || this.activityCapacity.invalid || this.activityWorkload.invalid || this.activityDatesError()) {
      this.activityForm.markAllAsTouched(); this.activityWorkload.markAsTouched(); this.activityCapacity.markAsTouched();
      this.errorMessage.set(this.activityCapacity.invalid ? 'Informe um limite de vagas inteiro, igual ou maior que zero.' : this.activityDatesError() ?? 'Revise os dados obrigatórios e os horários da atividade.');
      return;
    }

    const value = this.activityForm.getRawValue();
    const activityId = this.editingActivityId();
    const previous = this.activities().find(item => item.id === activityId);
    if (this.activityCapacity.dirty && this.activityCapacity.value === null && (previous?.max_capacity ?? previous?.capacity) != null) {
      this.errorMessage.set('Informe um número de vagas. Ainda não é possível remover o limite de uma atividade.');
      return;
    }
    const payload: ActivityPayload = {
      ...(this.activityCapacity.value !== null ? { max_capacity: this.activityCapacity.value } : {}),
      title: value.title.trim(),
      description: value.description.trim(),
      type: value.type,
      location: value.location.trim(),
      start_date: value.start_date,
      end_date: value.end_date,
      registration_policy: value.registration_policy,
      workload_hours: this.activityWorkload.value ?? Math.round((eventTimestamp(value.end_date, currentEvent.time_zone) - eventTimestamp(value.start_date, currentEvent.time_zone)) / 36000) / 100,
    };
    this.operation.set('activity');
    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.activitiesError.set(null);
    const request = activityId
      ? this.eventsService.updateActivity(activityId, payload)
      : this.eventsService.createActivity(currentEvent.id, {
          title: payload.title, description: payload.description,
          ...(payload.max_capacity != null ? { max_capacity: payload.max_capacity } : {}),
        }).pipe(
          switchMap((created) => {
            // Keep the persisted ID and input when PATCH fails: retry must not create duplicates.
            this.editingActivityId.set(created.id);
            this.activities.update((items) => [...items.filter((item) => item.id !== created.id), created]);
            return this.eventsService.updateActivity(created.id, payload);
          }),
        );

    request.pipe(
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: (activity) => {
        this.activities.update((activities) => [...activities.filter((item) => item.id !== activity.id), activity]);
        this.ensureActiveActivityDay();
        if (this.activityResponseMatchesPayload(activity, payload)) {
          this.successMessage.set(activityId
            ? 'Atividade atualizada na programação.'
            : 'Atividade adicionada à programação.');
        } else {
          this.errorMessage.set(
            'A resposta da API não confirmou todos os dados da atividade. Confira a programação antes de continuar.',
          );
          return;
        }
        this.editingActivityId.set(activity.id);
        this.activityForm.markAsPristine();
        this.peopleError.set('');
        this.saveActivityPeople(activity, keepOpen);
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível adicionar a atividade.'));
      },
    });
  }

  deleteActivity(activity: EventActivity): void {
    if (this.isBusy() || !this.canManageActivities()) return;
    if (typeof window !== 'undefined' && !window.confirm(`Excluir a atividade “${activity.title}”?`)) return;

    this.operation.set('activity');
    this.successMessage.set(null);
    this.errorMessage.set(null);
    this.eventsService.deleteActivity(activity.id).pipe(
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: (response) => {
        this.activities.update((activities) => activities.filter((item) => item.id !== activity.id));
        this.ensureActiveActivityDay();
        if (this.editingActivityId() === activity.id) this.cancelActivityEdit();
        this.successMessage.set(apiMessage(response, 'Atividade excluída da programação.'));
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível excluir a atividade.'));
      },
    });
  }

  editActivity(activity: EventActivity): void {
    if (this.isBusy() || !this.canManageActivities()) return;
    this.guestDirty.set(false);
    this.instructorForm.reset(); this.instructorInvitations.set([]); this.peopleError.set(''); this.peopleMessage.set('');
    const startDay = this.toLocalInput(activity.start_date ?? null).slice(0, 10);
    const fallbackDay = this.activitySchedule().find((day) => this.canAddActivityOnDay(day.key))?.key;
    const day = this.canAddActivityOnDay(startDay) ? startDay : fallbackDay;
    if (!day) {
      this.errorMessage.set('Defina o período do evento antes de editar a programação.');
      return;
    }
    this.activeActivityDay.set(day);
    this.activityDialogDay.set(day);
    // Do not silently shorten an existing activity spanning multiple days.
    this.activityCapacity.reset(activity.max_capacity ?? activity.capacity ?? null);
    this.activityWorkload.reset(activity.workload_hours ?? null);
    const endDay = this.toLocalInput(activity.end_date ?? null).slice(0, 10);
    this.activityDialogEndDay.set(this.canAddActivityOnDay(endDay) && endDay >= day ? endDay : day);
    this.editingActivityId.set(activity.id);
    this.loadInstructorInvitations(activity.id);
    this.activityGuestId.reset(); this.activityGuestRole.reset();
    this.loadGuestOptions(); this.loadLinkedGuests();
    this.activityForm.reset({
      title: activity.title,
      description: activity.description ?? '',
      type: activity.type ?? 'OTHER',
      location: activity.location ?? '',
      start_date: this.toLocalInput(activity.start_date ?? null),
      end_date: this.toLocalInput(activity.end_date ?? null),
      registration_policy: this.eventRegistrationRequired()
        ? activity.registration_policy ?? 'ACTIVITY_REGISTRANTS_ONLY'
        : 'PUBLIC',
    });
    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.activityDialog?.nativeElement.showModal();
  }

  /** The dedicated endpoint associates the image immediately, including for assigned editors. */
  uploadCover(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || this.uploadingCover() || this.isBusy()) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      this.errorMessage.set('Selecione um arquivo de imagem PNG, JPEG ou WebP.');
      input.value = '';
      return;
    }

    const currentEvent = this.event();
    if (!currentEvent) {
      this.errorMessage.set('Conclua as informações iniciais do evento antes de enviar a capa.');
      input.value = '';
      return;
    }
    this.uploadingCover.set(true);
    this.errorMessage.set(null);
    this.eventsService.uploadCover(currentEvent.id, file).pipe(
      finalize(() => {
        this.uploadingCover.set(false);
        input.value = '';
      }),
    ).subscribe({
      next: () => {
        const url = this.eventsService.coverUrl(currentEvent.id) + '?v=' + Date.now();
        this.event.update(event => event ? { ...event, cover_image_url: url } : event);
        this.presentationForm.controls.cover_image_url.setValue(url, { emitEvent: false });
        this.presentationForm.controls.cover_image_url.markAsTouched();
        this.successMessage.set('Imagem enviada e vinculada ao evento.');
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível enviar a imagem.'));
      },
    });
  }

  removeCover(): void {
    const event = this.event();
    if (!event || this.uploadingCover() || this.isBusy()) return;
    if (!window.confirm('Remover a imagem de capa deste evento?')) return;
    this.uploadingCover.set(true);
    this.errorMessage.set(null);
    this.eventsService.removeCover(event.id).pipe(finalize(() => this.uploadingCover.set(false))).subscribe({
      next: () => {
        this.event.update(current => current ? { ...current, cover_image_url: null } : current);
        this.presentationForm.controls.cover_image_url.setValue('', { emitEvent: false });
        this.successMessage.set('Imagem de capa removida.');
      },
      error: (error: unknown) => this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível remover a capa.')),
    });
  }

  cancelActivityEdit(): void {
    if (this.isBusy() || this.peopleBusy() || this.guestBusy()) return;
    if ((this.activityForm.dirty || this.activityCapacity.dirty || this.activityGuestId.dirty || this.instructorForm.dirty) && typeof window !== 'undefined'
      && !window.confirm('Descartar as alterações desta atividade?')) return;
    this.activityDialog?.nativeElement.close();
    this.activityDialogDay.set(null);
    this.activityDialogEndDay.set(null);
    this.editingActivityId.set(null);
    this.resetActivityForm();
  }

  onActivityDialogCancel(event: Event): void {
    event.preventDefault();
    this.cancelActivityEdit();
  }

  openActivityDialog(): void {
    const day = this.visibleActivityDay()?.key;
    if (!day || this.isBusy() || !this.canManageActivities() || !this.canAddActivityOnDay(day)) return;
    this.resetActivityForm();
    this.editingActivityId.set(null);
    this.activityDialogDay.set(day);
    this.activityDialogEndDay.set(day);
    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.activityPolicyMenuOpen.set(false);
    this.loadGuestOptions();
    this.expandSection('schedule-agenda');
    this.activityDialog?.nativeElement.showModal();
  }

  canAddActivityOnDay(day: string): boolean {
    const start = this.toLocalInput(this.event()?.start_date ?? null);
    const end = this.toLocalInput(this.event()?.end_date ?? null);
    return /^\d{4}-\d{2}-\d{2}$/.test(day) && !!start && !!end
      && start.slice(0, 10) <= day && day <= end.slice(0, 10);
  }

  activityTimeBounds(day: string | null): { min: string; max: string } {
    const start = this.toLocalInput(this.event()?.start_date ?? null);
    const end = this.toLocalInput(this.event()?.end_date ?? null);
    return {
      min: start.slice(0, 10) === day ? start.slice(11) : '00:00',
      max: end.slice(0, 10) === day ? end.slice(11) : '23:59',
    };
  }

  setActivityTime(field: 'start_date' | 'end_date', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    const day = field === 'start_date' ? this.activityDialogDay() : this.activityDialogEndDay();
    this.activityForm.controls[field].setValue(day && value ? `${day}T${value}` : '');
    this.activityForm.controls[field].markAsDirty();
  }

  toggleActivityPolicyMenu(): void {
    this.activityPolicyMenuOpen.update((open) => !open);
  }

  selectActivityPolicy(policy: ActivityRegistrationPolicyOption): void {
    this.activityForm.controls.registration_policy.setValue(policy.value);
    this.activityForm.controls.registration_policy.markAsDirty();
    this.activityPolicyMenuOpen.set(false);
  }

  closeActivityPolicyMenu(): void {
    this.activityPolicyMenuOpen.set(false);
  }

  selectActivityDay(dayKey: string): void {
    this.activeActivityDay.set(dayKey);
  }

  navigateActivityDays(event: KeyboardEvent, dayKey: string): void {
    const days = this.activitySchedule();
    const index = days.findIndex((day) => day.key === dayKey);
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % days.length; break;
      case 'ArrowLeft': next = (index - 1 + days.length) % days.length; break;
      case 'Home': next = 0; break;
      case 'End': next = days.length - 1; break;
      default: return;
    }
    event.preventDefault();
    this.selectActivityDay(days[next].key);
    (event.currentTarget as HTMLElement).parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  activityDatesError(): string | null {
    const start = this.activityForm.controls.start_date.value;
    const end = this.activityForm.controls.end_date.value;
    if (!start || !end) return null;
    if (this.activityDialogDay() && (start.slice(0, 10) !== this.activityDialogDay()
      || end.slice(0, 10) !== this.activityDialogEndDay())) {
      return 'Selecione novamente os horários para o dia indicado no formulário.';
    }

    const startTimestamp = eventTimestamp(start, this.timeZone.value);
    const endTimestamp = eventTimestamp(end, this.timeZone.value);
    if (!Number.isFinite(startTimestamp) || !Number.isFinite(endTimestamp)) {
      return 'Informe um horário válido para a atividade.';
    }
    if (startTimestamp >= endTimestamp) {
      return 'O término da atividade deve ocorrer depois do início.';
    }

    const eventStart = this.event()?.start_date;
    const eventEnd = this.event()?.end_date;
    if (
      eventStart
      && eventEnd
      && (startTimestamp < eventTimestamp(eventStart, this.timeZone.value) || endTimestamp > eventTimestamp(eventEnd, this.timeZone.value))
    ) {
      return 'A atividade deve acontecer dentro do período do evento.';
    }
    return null;
  }

  addEditor(): void {
    const currentEvent = this.event();
    if (!currentEvent || !this.canManageTeam() || this.editorForm.invalid || this.isBusy()) {
      this.editorForm.markAllAsTouched();
      return;
    }

    const email = this.editorForm.controls.email.value.trim();
    this.operation.set('editor');
    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.eventsService.addEditor(currentEvent.id, email).pipe(
      switchMap((response) => this.eventsService.getEditors(currentEvent.id).pipe(
        map((page) => ({
          response,
          editors: page.content.filter((editor) => editor.status !== 'REVOKED'),
        })),
        // A API já confirmou a inclusão; uma falha pontual na recarga não deve
        // transformar essa confirmação em uma falsa falha para o organizador.
        catchError(() => of({ response, editors: null as EventEditor[] | null })),
      )),
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: ({ response, editors }: { response: ApiMessage; editors: EventEditor[] | null }) => {
        this.editorForm.reset({ email: '' });
        if (editors !== null) this.editors.set(editors);

        const message = apiMessage(response, 'Colaborador adicionado à equipe com sucesso.');
        this.successMessage.set(editors === null
          ? `${message} A lista da equipe não pôde ser atualizada agora; recarregue a página para conferi-la.`
          : message,
        );
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível adicionar o editor.'));
      },
    });
  }

  removeEditor(editor: EventEditor): void {
    const currentEvent = this.event();
    if (!currentEvent || !this.canManageTeam() || this.isBusy()) return;

    this.operation.set('editor');
    this.successMessage.set(null);
    this.eventsService.removeEditor(currentEvent.id, editor.email_address).pipe(
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: () => {
        this.editors.update((editors) => editors.filter((item) => item.id !== editor.id));
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível remover o editor.'));
      },
    });
  }

  dismissFeedback(): void {
    this.errorMessage.set(null);
    this.successMessage.set(null);
  }

  retryLoadEvent(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id || this.isBusy()) return;
    this.errorMessage.set(null);
    this.loadEvent(id);
  }

  canDeactivate(): boolean {
    if ((!this.notices?.hasDraft() && !this.profileForm.dirty && !this.hasUnsavedChanges() && !this.guestDirty() && !this.rosterForm.dirty && !(this.activityDialogDay() && (this.activityForm.dirty || this.activityCapacity.dirty || this.activityGuestId.dirty || this.instructorForm.dirty))) || typeof window === 'undefined') return true;
    return window.confirm('Há alterações não salvas. Deseja sair mesmo assim?');
  }

  @HostListener('window:beforeunload', ['$event'])
  preventUnsavedUnload(event: BeforeUnloadEvent): void {
    if (this.notices?.hasDraft() || this.hasUnsavedChanges() || this.guestDirty() || this.profileForm.dirty || this.rosterForm.dirty || (this.activityDialogDay() && (this.activityForm.dirty || this.activityCapacity.dirty || this.activityGuestId.dirty || this.instructorForm.dirty))) event.preventDefault();
  }

  private loadEvent(id: string): void {
    this.operation.set('loading');
    this.eventsService.getById(id).pipe(
      finalize(() => this.operation.set('idle')),
    ).subscribe({
      next: (event) => {
        this.applyEvent(event);
        this.loadActivities(event.id);
        this.loadEditorAccess();
        this.loadEditors(event.id);
        this.loadEnrollments(event.id);
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.getErrorMessage(error, 'Não foi possível carregar o evento.'));
        this.editorAccessResolved.set(true);
      },
    });
  }

  private loadEditors(eventId: number): void {
    this.eventsService.getEditors(eventId).subscribe({
      next: (page) => {
        this.editors.set(page.content.filter((editor) => editor.status !== 'REVOKED'));
      },
      error: () => {
        this.editors.set([]);
      },
    });
  }

  private loadEditorAccess(): void {
    this.editorAccessResolved.set(false);
    this.eventsService.getEditableEvents(undefined, 50).subscribe({
      next: (page) => {
        this.editableEventIds.set(new Set(page.content.map((event) => event.id)));
        this.editorAccessResolved.set(true);
      },
      error: () => this.editorAccessResolved.set(true),
    });
  }

  private loadActivities(eventId: number): void {
    this.activitiesLoading.set(true);
    this.activitiesError.set(null);
    this.eventsService.getAllActivities(eventId).pipe(
      finalize(() => this.activitiesLoading.set(false)),
    ).subscribe({
      next: (activities) => {
        this.activities.set(activities);
        this.ensureActiveActivityDay();
        if (this.activeStep() === 'team') this.loadRosterFromInvitations();
      },
      // A atividade recém-criada continua visível caso a listagem falhe pontualmente.
      error: (error: unknown) => {
        this.activitiesError.set(this.getErrorMessage(error, 'Não foi possível atualizar a programação.'));
      },
    });
  }

  loadMoreEnrollments(): void {
    const currentEvent = this.event();
    const nextCursor = this.enrollmentsNextCursor();
    if (!currentEvent || !nextCursor || this.enrollmentsLoading()) return;

    this.enrollmentsLoading.set(true);
    this.enrollmentsError.set(null);
    this.eventsService.getEnrollments(currentEvent.id, nextCursor, 10, this.enrollmentSearchTerm(), this.appliedStatus()).pipe(
      finalize(() => this.enrollmentsLoading.set(false)),
    ).subscribe({
      next: (page) => {
        const byId = new Map(this.enrollments().map((enrollment) => [enrollment.id, enrollment]));
        page.content.forEach((enrollment) => byId.set(enrollment.id, enrollment));
        this.enrollments.set([...byId.values()]);
        this.enrollmentsNextCursor.set(page.next_cursor);
      },
      error: () => this.enrollmentsError.set('Não foi possível carregar mais inscritos.'),
    });
  }

  loadEnrollments(eventId: number, searchTerm = this.enrollmentSearchTerm()): void {
    if (!this.canViewEnrollments() || this.enrollmentsLoading()) return;

    this.enrollmentsLoading.set(true);
    this.enrollmentsError.set(null);
    this.eventsService.getEnrollments(eventId, undefined, 10, searchTerm, this.appliedStatus()).pipe(
      finalize(() => this.enrollmentsLoading.set(false)),
    ).subscribe({
      next: (page) => {
        this.enrollments.set(page.content);
        this.enrollmentsNextCursor.set(page.next_cursor);
      },
      error: () => {
        this.enrollments.set([]);
        this.enrollmentsError.set('Não foi possível carregar os inscritos deste evento.');
      },
    });
  }

  searchEnrollments(term: string): void {
    if (this.enrollmentsLoading()) return;
    const currentEvent = this.event();
    if (!currentEvent) return;

    const normalizedTerm = term.trim().slice(0, 100);
    this.appliedStatus.set(this.enrollmentFilter.value || undefined);
    this.enrollmentSearchTerm.set(normalizedTerm);
    this.enrollments.set([]);
    this.enrollmentsNextCursor.set(null);
    this.enrollmentsError.set(null);
    this.loadEnrollments(currentEvent.id, normalizedTerm);
  }

  private buildBasicUpdatePayload(): UpdateEventPayload {
    const value = this.form.getRawValue();
    return {
      ...(this.certificateHours.controls.workload_hours.value !== null ? { workload_hours: this.certificateHours.controls.workload_hours.value } : {}),
      ...(this.certificateHours.controls.team_certificate_workload_hours.value !== null ? { team_certificate_workload_hours: this.certificateHours.controls.team_certificate_workload_hours.value } : {}),
      ...(this.certificateHours.value.instructor_certificate_workload_hours != null ? { instructor_certificate_workload_hours: this.certificateHours.value.instructor_certificate_workload_hours } : {}),
      ...(this.certificateHours.value.guest_certificate_workload_hours != null ? { guest_certificate_workload_hours: this.certificateHours.value.guest_certificate_workload_hours } : {}),
      title: value.title,
      address: value.address.trim(),
      category: value.category,
      format: value.format,
      start_date: value.start_date,
      end_date: value.end_date,
      ...(this.eventRegistrationRequired() ? {
        enrollment_start_date: value.enrollment_start_date,
        enrollment_end_date: value.enrollment_end_date,
        enrollment_paused: value.enrollment_paused,
      } : {}),
    };
  }

  private buildCompleteUpdatePayload(): UpdateEventPayload {
    const presentation = this.presentationForm.getRawValue();
    return {
      ...this.buildBasicUpdatePayload(),
      ...(presentation.summary.trim() ? { summary: presentation.summary.trim() } : {}),
      ...(presentation.content.trim() ? { content: presentation.content.trim() } : {}),
    };
  }

  private applyEvent(
    event: EventDetails,
    presentation?: { summary: string; content: string; cover_image_url: string },
  ): void {
    const currentEvent = this.event();
    const formValue = this.form.getRawValue();
    const enrichedEvent: EventDetails = {
      ...(currentEvent ?? {}),
      ...event,
      max_capacity: event.max_capacity !== undefined ? event.max_capacity : currentEvent?.max_capacity,
      title: event.title ?? currentEvent?.title ?? formValue.title,
      slug: event.slug ?? currentEvent?.slug ?? '',
      format: event.format ?? currentEvent?.format ?? formValue.format,
      category: event.category ?? currentEvent?.category ?? formValue.category,
      time_zone: event.time_zone ?? currentEvent?.time_zone ?? this.timeZone.value,
      start_date: event.start_date ?? currentEvent?.start_date ?? formValue.start_date ?? null,
      end_date: event.end_date ?? currentEvent?.end_date ?? formValue.end_date ?? null,
      enrollment_start_date: event.enrollment_start_date
        ?? currentEvent?.enrollment_start_date
        ?? formValue.enrollment_start_date
        ?? null,
      enrollment_end_date: event.enrollment_end_date
        ?? currentEvent?.enrollment_end_date
        ?? formValue.enrollment_end_date
        ?? null,
      enrollment_paused: event.enrollment_paused
        ?? currentEvent?.enrollment_paused
        ?? formValue.enrollment_paused,
      summary: event.summary ?? presentation?.summary ?? null,
      content: event.content ?? presentation?.content ?? null,
      cover_image_url: event.cover_image_url ?? presentation?.cover_image_url ?? null,
      description: event.content ?? presentation?.content ?? event.description ?? event.summary ?? presentation?.summary ?? null,
      activities: currentEvent?.id === event.id ? this.activities() : event.activities ?? [],
    };
    if (this.event()?.id !== enrichedEvent.id) {
      this.instructorRoster.set(this.rosterDraft.read(enrichedEvent.id, this.authService.currentUserState()?.id ?? ''));
    }
    this.timeZone.reset(enrichedEvent.time_zone ?? DEFAULT_EVENT_TIME_ZONE, { emitEvent: false });
    this.event.set(enrichedEvent);
    this.certificateHours.reset({ workload_hours: enrichedEvent.workload_hours ?? null,
      instructor_certificate_workload_hours: enrichedEvent.instructor_certificate_workload_hours ?? null,
      guest_certificate_workload_hours: enrichedEvent.guest_certificate_workload_hours ?? null,
      team_certificate_workload_hours: enrichedEvent.team_certificate_workload_hours ?? null }, { emitEvent: false });
    this.eventCapacity.reset(enrichedEvent.max_capacity ?? null, { emitEvent: false });
    this.activities.set(enrichedEvent.activities ?? []);
    this.ensureActiveActivityDay();
    this.eventRegistrationPolicy.set(
      enrichedEvent.enrollment_start_date || enrichedEvent.enrollment_end_date
        ? 'REGISTRATION_REQUIRED'
        : 'OPEN_ACCESS',
    );
    this.conflictPolicy.setValue(enrichedEvent.schedule_conflict_policy ?? 'PREVENT', { emitEvent: false });
    this.form.reset({
      title: enrichedEvent.title ?? '',
      address: enrichedEvent.address ?? '',
      category: enrichedEvent.category ?? 'ACADEMIC_EDUCATIONAL',
      format: enrichedEvent.format ?? 'IN_PERSON',
      start_date: this.toLocalInput(enrichedEvent.start_date),
      end_date: this.toLocalInput(enrichedEvent.end_date),
      enrollment_start_date: this.toLocalInput(enrichedEvent.enrollment_start_date ?? null),
      enrollment_end_date: this.toLocalInput(enrichedEvent.enrollment_end_date ?? null),
      enrollment_paused: enrichedEvent.enrollment_paused ?? false,
    }, { emitEvent: false });
    this.presentationForm.reset({
      summary: enrichedEvent.summary ?? '',
      content: enrichedEvent.content ?? '',
      cover_image_url: enrichedEvent.cover_image_url ?? '',
    }, { emitEvent: false });
    this.hasUnsavedChanges.set(false);
  }

  private hasValidDates(): boolean {
    const start = this.form.controls.start_date.value;
    const end = this.form.controls.end_date.value;
    return this.timeZone.valid && Boolean(start && end && eventTimestamp(start, this.timeZone.value) <= eventTimestamp(end, this.timeZone.value));
  }

  private resetActivityForm(): void {
    this.resumeActivity.set(false);
    this.activityCapacity.reset();
    this.activityGuestId.reset(); this.activityGuestRole.reset();
    this.linkedGuests.set([]); this.linkedGuestsCursor.set(null);
    this.guestDirty.set(false);
    this.instructorForm.reset(); this.instructorInvitations.set([]); this.peopleError.set(''); this.peopleMessage.set('');
    this.activityForm.reset({
      title: '',
      description: '',
      type: 'LECTURE',
      location: '',
      start_date: '',
      end_date: '',
      registration_policy: this.eventRegistrationRequired() ? 'ACTIVITY_REGISTRANTS_ONLY' : 'PUBLIC',
    });
  }

  private ensureActiveActivityDay(): void {
    const schedule = this.activitySchedule();
    if (!schedule.some((day) => day.key === this.activeActivityDay())) {
      this.activeActivityDay.set(schedule[0]?.key ?? null);
    }
  }

  private activityResponseMatchesPayload(activity: EventActivity, payload: ActivityPayload): boolean {
    const sameDate = (left: string | null | undefined, right: string): boolean => {
      if (!left) return false;
      const leftTimestamp = new Date(left).getTime();
      const rightTimestamp = new Date(right).getTime();
      return Number.isFinite(leftTimestamp) && Number.isFinite(rightTimestamp)
        ? leftTimestamp === rightTimestamp
        : left === right;
    };
    return activity.type === payload.type
      && (!payload.location || activity.location?.trim() === payload.location)
      && sameDate(activity.start_date, payload.start_date)
      && sameDate(activity.end_date, payload.end_date)
      && activity.registration_policy === payload.registration_policy
      && (payload.max_capacity === undefined || activity.max_capacity === payload.max_capacity);
  }

  enrollmentDatesError(): string | null {
    if (!this.eventRegistrationRequired()) return null;

    const start = this.form.controls.enrollment_start_date.value;
    const end = this.form.controls.enrollment_end_date.value;
    const eventEnd = this.form.controls.end_date.value;

    if (!start && !end) return 'Defina a abertura e o encerramento das inscrições ou escolha acesso livre.';
    if (!start || !end) return 'Informe a abertura e o encerramento das inscrições.';
    if (eventTimestamp(start, this.timeZone.value) > eventTimestamp(end, this.timeZone.value)) {
      return 'O encerramento deve ocorrer depois da abertura das inscrições.';
    }
    if (![start, end].every(value => Number.isFinite(eventTimestamp(value, this.timeZone.value)))) return 'Revise o período de inscrições e o fuso do evento.';
    if (eventEnd && eventTimestamp(end, this.timeZone.value) > eventTimestamp(eventEnd, this.timeZone.value)) {
      return 'As inscrições devem encerrar até o término do evento.';
    }

    return null;
  }

  private hasValidEnrollmentDates(): boolean {
    return this.enrollmentDatesError() === null;
  }

  private hasEnrollmentSettings(): boolean {
    return this.eventRegistrationRequired();
  }

  private advanceTo(step: EventEditorStep): void {
    this.lastUnlockedStep.update((lastStep) => Math.max(lastStep, this.stepIndex(step)));
    this.activeStep.set(step);
    if (step === 'team' && this.event()) {
      if (this.canViewEnrollments()) this.loadEnrollments(this.event()!.id);
      this.loadProfiles();
      this.loadRosterFromInvitations();
    }
  }

  private stepIndex(step: EventEditorStep): number {
    return this.steps.findIndex((item) => item.value === step);
  }

  private toLocalInput(value: string | null): string {
    return eventLocalInput(value, this.timeZone.value);
  }

  private getErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      const message = apiErrorMessage(error, '');
      if (message) return message;
      if (error.status === 403) return 'Você não tem permissão para realizar esta operação.';
      if (error.status === 404) return 'O recurso solicitado não foi encontrado.';
    }
    return fallback;
  }
}
