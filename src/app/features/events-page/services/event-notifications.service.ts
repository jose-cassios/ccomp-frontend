import { Injectable, inject, signal } from '@angular/core';
import { HttpParams } from '@angular/common/http';
import { ApiService } from '../../../core/api/api.service';

interface Page<T> { content: T[]; next_cursor?: string; nextCursor?: string }
interface Notice { id: number; event_id: number; activity_id?: number; sender_name: string; title: string; message: string }
export interface InboxNotice extends Notice { sent_at: string; unread: boolean }
export interface SentNotice extends Notice { created_at: string; audience: 'EVENT' | 'ACTIVITY' | 'SELECTED'; status: string; recipient_count: number }
export interface Delivery {
  notification_id: number; status: string; recipient_count: number; email_pending: number;
  email_sent: number; email_failed: number; outbox_pending: number; last_outbox_error?: string;
}
@Injectable({ providedIn: 'root' })
export class EventNotificationsService {
  private readonly api = inject(ApiService);
  private readonly inbox = '/events/me/notifications';
  readonly unread = signal(0);
  private params(cursor?: string) {
    return cursor ? new HttpParams().set('nextCursor', cursor) : new HttpParams();
  }
  count() { return this.api.get<number>(this.inbox + '/unread-count'); }
  mine(unreadOnly: boolean, cursor?: string) {
    return this.api.get<Page<InboxNotice>>(this.inbox, {params: this.params(cursor).set('unreadOnly', unreadOnly)});
  }
  read(id?: number) {
    return this.api.put<unknown>(this.inbox + (id ? '/' + id + '/read' : '/read-all'), null);
  }
  private base(eventId: number) { return '/events/' + eventId + '/notifications'; }
  sent(eventId: number, cursor?: string) {
    return this.api.get<Page<SentNotice>>(this.base(eventId), {params: this.params(cursor)});
  }
  delivery(eventId: number, id: number) {
    return this.api.get<Delivery>(this.base(eventId) + '/' + id + '/delivery');
  }
  retry(eventId: number, id: number, kind: 'failed' | 'dispatch') {
    return this.api.post(this.base(eventId) + '/' + id + '/retry-' + kind, null);
  }
  send(eventId: number, notification: {title: string; message: string}, activityId: number, recipients: string[]) {
    const path = recipients.length ? '/selected' : activityId ? '/activities/' + activityId : '';
    const body = recipients.length
      ? { activity_id: activityId || null, recipient_user_ids: recipients, notification } : notification;
    return this.api.post<{id: number; status: string}>(this.base(eventId) + path, body);
  }
}
