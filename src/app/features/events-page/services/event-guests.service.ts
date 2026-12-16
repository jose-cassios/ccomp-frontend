import { Injectable, inject } from '@angular/core';
import { HttpParams } from '@angular/common/http';
import { EMPTY, expand, map, reduce } from 'rxjs';
import { ApiService } from '../../../core/api/api.service';
import { ApiConfig } from '../../../core/api/api.config';
import { ApiMessage, EventActivity } from '../models/event.model';

export interface EventGuest {
  id: number;
  user_id: string;
  status: 'CONFIRMED' | 'CANCELED';
  visibility: 'PUBLIC' | 'PRIVATE';
  name?: string;
  image_url?: string;
  email?: string;
  description?: string;
  event_guest_id?: number;
  role?: GuestRole;
}
export type GuestRole = 'PRESENTER' | 'ASSISTANT' | 'SPECIAL_GUEST' | 'MODERATOR' | 'LISTENER';
export interface GuestProfile { name: string; description: string; account_email?: string; }
export interface GuestCreatedResponse extends ApiMessage { id?: number; }
interface WireGuest extends Omit<EventGuest, 'user_id'> {
  user_id?: string; userId?: string; imageUrl?: string; email_address?: string; emailAddress?: string;
  image_key?: string; imageKey?: string; eventGuestId?: number;
}
interface Page<T> { content: T[]; next_cursor?: string | null; nextCursor?: string | null }

@Injectable({ providedIn: 'root' })
export class EventGuestsService {
  private readonly api = inject(ApiService);
  private readonly config = inject(ApiConfig);
  create(eventId: number, profile: GuestProfile) {
    return this.api.post<GuestCreatedResponse>(`/events/${eventId}/guests`, profile);
  }
  allGuests(eventId: number, activityId?: number) {
    const cursors = new Set<string>();
    return this.guests(eventId, undefined, activityId).pipe(
      expand(page => {
        if (!page.next_cursor || cursors.has(page.next_cursor)) return EMPTY;
        cursors.add(page.next_cursor);
        return this.guests(eventId, page.next_cursor, activityId);
      }),
      reduce((rows, page) => [...rows, ...page.content], [] as EventGuest[]),
    );
  }
  profile(eventId: number, guestId: number, profile: GuestProfile) {
    return this.api.patch<ApiMessage>(`/events/${eventId}/guests/${guestId}/profile`, profile);
  }
  associate(eventId: number, guestId: number, activityId: number, role: GuestRole) {
    return this.api.post<void>(`/events/${eventId}/guests/${guestId}/activities/${activityId}`, { role });
  }
  uploadImage(eventId: number, guestId: number, file: File) {
    const body = new FormData(); body.append('file', file);
    return this.api.post<ApiMessage>(`/events/${eventId}/guests/${guestId}/image`, body);
  }
  removeImage(eventId: number, guestId: number) {
    return this.api.delete<void>(`/events/${eventId}/guests/${guestId}/image`);
  }
  guests(eventId: number, cursor?: string, activityId?: number, term = '') {
    const path = activityId ? `/events/activities/${activityId}/guests` : `/events/${eventId}/guests`;
    return this.api.get<Page<WireGuest | { eventGuest?: WireGuest; event_guest?: WireGuest }>>(path, {
      params: !activityId && term.trim() ? this.params(cursor).set('searchTerm', term.trim()) : this.params(cursor),
    }).pipe(map((page) => ({
      content: page.content.map((row) => {
        const guest = ('eventGuest' in row ? row.eventGuest : undefined)
          ?? ('event_guest' in row ? row.event_guest : undefined) ?? row as WireGuest;
        return { ...guest, user_id: guest.user_id ?? guest.userId ?? '',
          event_guest_id: guest.event_guest_id ?? guest.eventGuestId,
          image_url: (guest.image_key ?? guest.imageKey)
            ? this.config.buildUrl(`/events/${eventId}/guests/${guest.event_guest_id ?? guest.eventGuestId ?? guest.id}/image`)
            : guest.image_url ?? guest.imageUrl,
          email: guest.email ?? guest.email_address ?? guest.emailAddress,
        } as EventGuest;
      }),
      next_cursor: page.next_cursor ?? page.nextCursor ?? null,
    })));
  }
  linkAccount(eventId: number, guestId: number, activityId: number, email: string) {
    return this.api.patch<void>(`/events/${eventId}/guests/${guestId}/account`, { activity_id: activityId, email: email.trim() });
  }
  activities(eventId: number, guestId: number) {
    return this.api.get<EventActivity[]>(`/events/${eventId}/guests/${guestId}/activities`);
  }
  images(eventId: number) {
    return this.api.get<{guest_id: number; content_type: string; content: string}[]>(`/events/${eventId}/guests/images`).pipe(
      map(items => new Map(items.filter(item => /^image\/(png|jpeg|webp)$/i.test(item.content_type) && item.content)
        .map(item => [item.guest_id, 'data:' + item.content_type + ';base64,' + item.content]))),
    );
  }
  deleteGuest(eventId: number, guestId: number) {
    return this.api.delete<void>(`/events/${eventId}/guests/${guestId}`);
  }
  update(eventId: number, guestId: number, update: Partial<Pick<EventGuest, 'status' | 'visibility'>>) {
    return this.api.patch<ApiMessage>(`/events/${eventId}/guests/${guestId}`, update);
  }
  private params(cursor?: string) {
    let params = new HttpParams().set('pageSize', '20');
    if (cursor) params = params.set('cursor', cursor);
    return params;
  }
}
