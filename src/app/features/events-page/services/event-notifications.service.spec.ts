import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { EventNotificationsService } from './event-notifications.service';

describe('Event notifications', () => {
  let api: EventNotificationsService;
  let http: HttpTestingController;
  const sent = '/events/7/notifications';
  const inbox = '/events/me/notifications';
  const message = { title: 'Programação', message: 'A oficina mudou de sala.' };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(EventNotificationsService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function request(method: string, path: string) {
    return http.expectOne(r => r.method === method && r.url.endsWith(path));
  }

  it('uses the correct audience and nests the message only for selected recipients', () => {
    for (const activity of [0, 8]) {
      api.send(7, message, activity, []).subscribe();
      const everyone = request('POST', sent + (activity ? '/activities/8' : ''));
      expect(everyone.request.body).toEqual(message);
      everyone.flush({ id: 2, status: 'QUEUED' });

      api.send(7, message, activity, ['user']).subscribe();
      const selected = request('POST', sent + '/selected');
      expect(selected.request.body).toEqual({
        notification: message, recipient_user_ids: ['user'], activity_id: activity || null,
      });
      selected.flush({ id: 3, status: 'QUEUED' });
    }
  });

  it('paginates unread messages and marks one or all as read', () => {
    api.count().subscribe(n => expect(n).toBe(2));
    request('GET', inbox + '/unread-count').flush(2);
    api.mine(true, 'page2').subscribe();
    const page = request('GET', inbox);
    expect(page.request.params.get('unreadOnly')).toBe('true');
    expect(page.request.params.get('nextCursor')).toBe('page2');
    page.flush({ content: [] });
    api.read(12).subscribe();
    request('PUT', inbox + '/12/read').flush(null);
    api.read().subscribe();
    request('PUT', inbox + '/read-all').flush({});
  });

  it('queries delivery and distinguishes failed emails from pending dispatches', () => {
    api.sent(7, 'next').subscribe();
    const history = request('GET', sent);
    expect(history.request.params.get('nextCursor')).toBe('next');
    history.flush({ content: [] });
    api.delivery(7, 2).subscribe();
    request('GET', sent + '/2/delivery').flush({});
    for (const kind of ['failed', 'dispatch'] as const) {
      api.retry(7, 2, kind).subscribe();
      request('POST', sent + '/2/retry-' + kind).flush({});
    }
  });
});
