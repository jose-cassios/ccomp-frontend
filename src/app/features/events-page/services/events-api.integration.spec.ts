import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CertificatesService } from './certificates.service';
import { EventsService } from './events.service';
import { EventGuestsService } from './event-guests.service';
import { EventActivity } from '../models/event.model';

describe('Updated events API contracts', () => {
  let http: HttpTestingController;
  let events: EventsService;
  let guests: EventGuestsService;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    events = TestBed.inject(EventsService);
    guests = TestBed.inject(EventGuestsService);
  });
  afterEach(() => http.verify());

  it('uploads and removes covers through the event-specific multipart endpoint', () => {
    const file = new File(['png'], 'cover.png', { type: 'image/png' });
    events.uploadCover(7, file).subscribe();
    const upload = http.expectOne(r => r.url.endsWith('/events/7/images/cover'));
    expect(upload.request.method).toBe('POST');
    expect(upload.request.body.get('file')).toBe(file);
    upload.flush({ response: 'Imagem atualizada' });
    events.removeCover(7).subscribe();
    const removal = http.expectOne(r => r.url.endsWith('/events/7/images/cover'));
    expect(removal.request.method).toBe('DELETE');
    removal.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('maps storage keys from details and legacy list fields to the image proxy', () => {
    events.getById(7).subscribe(event => expect(event.cover_image_url).toBe(events.coverUrl(7)));
    http.expectOne(r => r.url.endsWith('/events/7')).flush({ id: 7, coverImageKey: 'events/7/cover/image.png' });
    events.search().subscribe(page => expect(page.content[0].cover_image_url).toBe(events.coverUrl(7)));
    http.expectOne(r => r.url.endsWith('/events/search')).flush({ content: [{ id: 7, coverImageUrl: 'events/7/cover/image.png' }] });
  });

  it('normalizes snake and camel IANA zones and inherits the parent zone for embedded activities', () => {
    events.getById(7).subscribe(event => {
      expect(event.time_zone).toBe('America/Manaus');
      expect(event.start_date).toBe('2026-11-08T09:05:00');
      expect(event.activities?.[0].time_zone).toBe('America/Manaus');
    });
    http.expectOne(r => r.url.endsWith('/events/7')).flush({ id: 7, time_zone: 'America/Manaus', start_date: '2026-11-08T09:05:00', activities: [{id: 2}] });
    events.search().subscribe(page => expect(page.content[0].time_zone).toBe('America/Fortaleza'));
    http.expectOne(r => r.url.endsWith('/events/search')).flush({ content: [{ id: 7, timeZone: 'America/Fortaleza' }] });
    events.getActivities(7).subscribe(page => expect(page.content[0].time_zone).toBe('America/Noronha'));
    http.expectOne(r => r.url.endsWith('/events/7/activities')).flush({ content: [{ id: 2, time_zone: 'America/Noronha' }] });
  });

  it('cancels activity registration at unsubscribe, independently of event registration', () => {
    events.unsubscribeActivity(7).subscribe();
    const request = http.expectOne(r => r.url.endsWith('/events/activities/7/unsubscribe'));
    expect(request.request.method).toBe('DELETE');
    request.flush({ response: 'Cancelada' });
  });

  it('collects every subscription page and normalizes dates', () => {
    let result: EventActivity[] = [];
    events.getMyActivitySubscriptions(7).subscribe(items => result = items);
    http.expectOne(r => r.url.endsWith('/events/7/activities/my-subscriptions') && !r.params.has('cursor'))
      .flush({ content: [{id: 1, eventId: 7, startDate: '2026-09-20T10:00:00'}], nextCursor: 'next' });
    http.expectOne(r => r.params.get('cursor') === 'next')
      .flush({ content: [{id: 2, event_id: 7, start_date: '2026-09-20T11:00:00'}], next_cursor: null });
    expect(result.map(a => a.id)).toEqual([1, 2]);
    expect(result[0].start_date).toBe('2026-09-20T10:00:00');
  });

  it('uses the conflict and activity enrollment routes with cursor, not nextCursor', () => {
    events.getActivityConflicts(3).subscribe();
    http.expectOne(r => r.url.endsWith('/events/activities/3/conflicts')).flush({content: [], next_cursor: null});
    events.getActivityEnrollments(3, 'page2').subscribe(page => {
      expect(page.content[0].user?.email_address).toBe('a@example.com');
      expect(page.content[0].status).toBe('CONFIRMED');
    });
    const request = http.expectOne(r => r.url.endsWith('/events/activities/3/enrollments'));
    expect(request.request.params.get('cursor')).toBe('page2');
    expect(request.request.params.has('nextCursor')).toBe(false);
    request.flush({content: [{id: 1, user: {id: 'u', name: 'Ana', emailAddress: {value: 'a@example.com'}}}]});
  });

  it('uses event enrollment IDs for activity changes and keeps canceled rows distinguishable', () => {
    events.getActivityEnrollments(3).subscribe(page => {
      expect(page.content[0]).toMatchObject({ id: 17, status: 'CANCELED', activity_canceled: true, event_status: 'CHECKED_IN' });
    });
    const path = '/events/activities/3/enrollments';
    http.expectOne(r => r.url.endsWith(path)).flush({ content: [
      { id: 17, canceled: true, have_check_in: true, event_enrollment_status: 'CHECKED_IN', user: { id: 'u' } },
    ] });
    events.changeActivityEnrollment(3, 42, false).subscribe();
    http.expectOne(r => r.method === 'DELETE' && r.url.endsWith(path + '/42')).flush({});
    events.changeActivityEnrollment(3, 42, true).subscribe();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith(path + '/42/restore')).flush({});
    events.changeEnrollmentStatus(7, 42, 'BANNED').subscribe();
    const status = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/events/7/enrollments/42/status'));
    expect(status.request.body).toEqual({ status: 'BANNED' });
    status.flush({});
  });

  it('keeps bulk attendance and certificate requests scoped to the selected event or activity', () => {
    events.markAllActivityAttendance(3).subscribe();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/events/activity/3/attendance/all')).flush({});
    const certificates = TestBed.inject(CertificatesService);
    certificates.emailAllParticipants(7).subscribe();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/events/7/certificates/manual/email/all')).flush({});
    certificates.emailAllParticipants(7, 3).subscribe();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/events/7/activities/3/certificates/manual/email/all')).flush({});
  });

  it('links a guest to an existing account in an activity', () => {
    guests.linkAccount(7, 8, 3, ' a@example.com ').subscribe();
    const link = http.expectOne(r => r.url.endsWith('/events/7/guests/8/account'));
    expect(link.request.method).toBe('PATCH');
    expect(link.request.body).toEqual({ email: 'a@example.com', activity_id: 3 });
    link.flush(null);
  });

  it('searches guests by name and normalizes nested activity guests', () => {
    guests.guests(7, 'cursor', undefined, ' Ana ').subscribe();
    const request = http.expectOne(r => r.url.endsWith('/events/7/guests'));
    expect(request.request.params.get('searchTerm')).toBe('Ana');
    expect(request.request.params.get('cursor')).toBe('cursor');
    request.flush({content: []});
    guests.guests(7, undefined, 3).subscribe(page => expect(page.content[0].user_id).toBe('u'));
    http.expectOne(r => r.url.endsWith('/events/activities/3/guests')).flush({content: [{id: 2, event_guest: {id: 1, user_id: 'u', status: 'CONFIRMED', visibility: 'PUBLIC'}}]});
  });

  it('updates and deletes guest profiles using the event and profile ids', () => {
    guests.update(7, 4, {visibility: 'PRIVATE'}).subscribe();
    const update = http.expectOne(r => r.url.endsWith('/events/7/guests/4'));
    expect(update.request.method).toBe('PATCH');
    expect(update.request.body).toEqual({visibility: 'PRIVATE'});
    update.flush({});
    guests.deleteGuest(7, 8).subscribe();
    const cancel = http.expectOne(r => r.url.endsWith('/events/7/guests/8'));
    expect(cancel.request.method).toBe('DELETE'); cancel.flush({});
  });
});
