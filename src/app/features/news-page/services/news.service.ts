import { ApiConfig } from '../../../core/api/api.config';
import { Injectable, inject } from '@angular/core';
import { Observable, map, catchError, of, switchMap, throwError } from 'rxjs';
import { ApiService } from '../../../core/api/api.service';
import {
  NewsItemType,
  MessageResponse,
  NewsEditorUser,
  NewsPageResponse,
  NewsSearchFilter,
  NewsUpdatePayload,
  UserNewsResponse,
} from '../interface/news.interface';
import { HttpErrorResponse, HttpParams } from '@angular/common/http';

@Injectable({
  providedIn: 'root',
})
export class NewsService {
  private readonly config = inject(ApiConfig);
  constructor(private api: ApiService) {}

  resolveCover(url: string | null): string | null {
    return url?.startsWith('/api/news/') ? this.config.buildUrl(url.slice(4)) : url;
  }

  private readonly normalize = (news: NewsItemType): NewsItemType => ({
    ...news, cover_image_url: this.resolveCover(news.cover_image_url),
  });

  uploadCover(id: number, file: File) {
    const body = new FormData();
    body.append('file', file);
    return this.api.post<void>(`/news/${id}/images/cover`, body);
  }

  removeCover(id: number) {
    return this.api.delete<void>(`/news/${id}/images/cover`);
  }

  getAll(
    filter: NewsSearchFilter = {},
    nextCursor?: string,
    pageSize = 10,
  ): Observable<NewsPageResponse> {
    let params = new HttpParams().set('pageSize', pageSize.toString());
    if (nextCursor) {
      params = params.set('nextCursor', nextCursor);
    }

    return this.api.post<NewsPageResponse>('/news/search', filter, { params }).pipe(
      map(page => ({ ...page, content: page.content.map(this.normalize) })),
    );
  }

  getBySlug(slug: string): Observable<NewsItemType> {
    return this.api.get<NewsItemType>(`/news/${slug}`).pipe(map(this.normalize));
  }

  getById(id: number | string): Observable<NewsItemType> {
    return this.api.get<NewsItemType>(`/news/admin/${id}`).pipe(map(this.normalize));
  }

  getMine(): Observable<UserNewsResponse> {
    return this.api.get<UserNewsResponse>('/news/me').pipe(
      map(rows => ({ author: rows.author.map(this.normalize), editor: rows.editor.map(this.normalize) })),
    );
  }

  create(): Observable<NewsItemType> {
    return this.api.post<NewsItemType>('/news/create', {});
  }

  update(id: number | string, newsData: NewsUpdatePayload): Observable<NewsItemType> {
    return this.api.patch<NewsItemType>(`/news/${id}`, newsData).pipe(map(this.normalize));
  }

  publish(id: number | string): Observable<void> {
    return this.api.post<void>(`/news/${id}/publish`, {});
  }

  delete(id: number | string): Observable<MessageResponse> {
    return this.api.delete<MessageResponse>(`/news/${id}`).pipe(
      switchMap((response) => this.getById(id).pipe(
        switchMap(() => throwError(() => new HttpErrorResponse({ status: 502, error: {
          message: 'A API respondeu à exclusão, mas a notícia continua cadastrada. A exclusão ainda precisa ser corrigida no backend.',
        } }))),
        catchError((error: unknown) => error instanceof HttpErrorResponse && error.status === 404
          ? of(response) : throwError(() => error)),
      )),
    );
  }

  getEditors(newsId: number | string): Observable<NewsEditorUser[]> {
    return this.api.get<NewsEditorUser[]>(`/news/${newsId}/editors`);
  }

  addEditor(newsId: number | string, email: string): Observable<MessageResponse> {
    return this.api.post<MessageResponse>(
      `/news/${newsId}/editors/${encodeURIComponent(email)}`,
      {},
    );
  }

  removeEditor(newsId: number | string, email: string): Observable<MessageResponse> {
    return this.api.delete<MessageResponse>(
      `/news/${newsId}/editors/${encodeURIComponent(email)}`,
    );
  }
}
