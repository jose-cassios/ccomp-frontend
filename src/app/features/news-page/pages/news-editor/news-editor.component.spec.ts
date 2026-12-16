import { signal } from '@angular/core';
import { AuthService } from '../../../auth/services/auth.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { NewsItemType } from '../../interface/news.interface';
import { NewsService } from '../../services/news.service';
import { NewsEditorComponent } from './news-editor.component';

describe('NewsEditorComponent', () => {
  const role = signal('STAFF');
  const route = { snapshot: { paramMap: convertToParamMap({}) } };
  let component: NewsEditorComponent;
  let fixture: ComponentFixture<NewsEditorComponent>;

  const createdNews: NewsItemType = {
    id: 42,
    title: 'News Title',
    slug: 'news-title-a1b2c3',
    summary: null,
    cover_image_url: null,
    featured: false,
    published_at: null,
    updated_at: '2026-08-11T12:00:00',
    content: 'Default content',
  };
  const savedNews: NewsItemType = {
    ...createdNews,
    title: 'Título completo da notícia',
    summary: 'Resumo suficientemente completo.',
    cover_image_url: 'https://example.com/capa.jpg',
    content: '## Conteúdo\n\nTexto suficientemente completo para salvar.',
  };

  const newsService = {
    uploadCover: vi.fn(() => of(void 0)),
    removeCover: vi.fn(() => of(void 0)),
    resolveCover: (url: string) => 'https://example.com' + url,
    getMine: vi.fn(() => of({ author: [], editor: [] })),
    create: vi.fn(() => of(createdNews)),
    update: vi.fn(() => of(savedNews)),
    publish: vi.fn(() => of(void 0)),
    delete: vi.fn(() => of({ message: 'Notícia deletada com sucesso.' })),
    getById: vi.fn(() => of({ ...savedNews, published_at: '2026-08-11T15:00:00' })),
    getEditors: vi.fn(() => of([])),
    addEditor: vi.fn(() => of({ response: 'Editor adicionado.' })),
    removeEditor: vi.fn(() => of({ response: 'Editor removido.' })),
  };

  beforeEach(async () => {
    vi.clearAllMocks(); role.set('STAFF'); route.snapshot.paramMap = convertToParamMap({});
    await TestBed.configureTestingModule({
      imports: [NewsEditorComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { isAuthenticatedState: () => true, hasAnyRole: (allowed: readonly string[]) => allowed.includes(role()) } },
        {
          provide: ActivatedRoute,
          useValue: route,
        },
        { provide: NewsService, useValue: newsService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(NewsEditorComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create the template and patch only the update contract fields', () => {
    component.form.setValue({
      title: savedNews.title,
      summary: savedNews.summary ?? '',
      cover_image_url: savedNews.cover_image_url ?? '',
      featured: savedNews.featured,
      content: savedNews.content ?? '',
    });

    component.save();

    expect(newsService.create).toHaveBeenCalledOnce();
    expect(newsService.update).toHaveBeenCalledWith(createdNews.id, {
      title: savedNews.title,
      summary: savedNews.summary,
      featured: savedNews.featured,
      content: savedNews.content,
    });
    expect(component.news()?.id).toBe(createdNews.id);
    expect(component.hasUnsavedChanges()).toBe(false);
    expect(component.canPublish()).toBe(true);
  });

  it('should block publishing dirty content and update state after a saved publication', () => {
    component.form.setValue({
      title: savedNews.title,
      summary: savedNews.summary ?? '',
      cover_image_url: savedNews.cover_image_url ?? '',
      featured: savedNews.featured,
      content: savedNews.content ?? '',
    });
    component.save();

    component.form.controls.summary.setValue('Resumo alterado e ainda não salvo.');
    component.publish();
    expect(newsService.publish).not.toHaveBeenCalled();

    component.save();
    component.publish();

    expect(newsService.publish).toHaveBeenCalledWith(createdNews.id);
    expect(newsService.getById).toHaveBeenCalledWith(createdNews.id);
    expect(component.isPublished()).toBe(true);
  });

  it('keeps a published news editable and sends its updates through PATCH', () => {
    const publishedNews = { ...savedNews, published_at: '2026-08-11T15:00:00' };
    (component as any).applyNews(publishedNews);
    component.form.controls.summary.setValue('Resumo atualizado após a publicação.');
    component.save();

    expect(component.form.enabled).toBe(true);
    expect(newsService.update).toHaveBeenCalledWith(publishedNews.id, expect.objectContaining({
      summary: 'Resumo atualizado após a publicação.',
    }));
  });

  it('should delete the current draft after confirmation', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    component.news.set(savedNews);
    component.isAuthor.set(true);

    component.deleteNews();

    expect(newsService.delete).toHaveBeenCalledWith(savedNews.id);
    expect(component.hasUnsavedChanges()).toBe(false);
  });

  it.each(['ADM', 'MODERATOR'])('allows %s to load and save another author published news', roleName => {
    role.set(roleName);
    route.snapshot.paramMap = convertToParamMap({ id: '42' });
    component.ngOnInit(); fixture.detectChanges();
    expect(newsService.getById).toHaveBeenCalledWith('42'); expect(component.isAuthor()).toBe(false);
    expect(component.form.enabled).toBe(true);
    component.form.controls.summary.setValue('Resumo revisado pela administração.'); component.save();
    expect(newsService.update).toHaveBeenCalledWith(42, expect.objectContaining({ summary: 'Resumo revisado pela administração.' }));
  });
  it('allows administrators to publish a saved draft even when the personal news lookup fails', () => {
    role.set('ADM'); newsService.getById.mockReturnValueOnce(of(savedNews as any));
    newsService.getMine.mockReturnValueOnce(throwError(() => new Error('unavailable')));
    route.snapshot.paramMap = convertToParamMap({ id: '42' }); component.ngOnInit();
    expect(component.isAuthor()).toBe(false); expect(component.canPublish()).toBe(true);
    component.publish(); expect(newsService.publish).toHaveBeenCalledWith(42);
  });
  it('keeps publication and administrative controls unavailable to nonauthor STAFF', () => {
    (component as any).applyNews(savedNews); fixture.detectChanges(); component.publish();
    expect(component.canAdministerNews()).toBe(false); expect(newsService.publish).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.button--danger')).toBeNull();
  });
  it('should show feedback and allow it to be dismissed', () => {
    component.successMessage.set('Notícia salva com sucesso.');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.feedback-toast--success')?.textContent).toContain(
      'Notícia salva com sucesso.',
    );

    component.dismissFeedback();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.feedback-viewport')).toBeNull();
  });

  afterEach(() => vi.restoreAllMocks());

  it('previews the cover locally and uploads it when saving', () => {
    (component as any).applyNews(savedNews);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const file = new File(['image'], 'capa.png', { type: 'image/png' });
    const upload = new Subject<undefined>();
    newsService.uploadCover.mockReturnValueOnce(upload);
    component.uploadCover({ target: {files: [file]} } as unknown as Event);
    expect(component.coverPreviewUrl()).toBe('blob:preview');
    expect(newsService.uploadCover).not.toHaveBeenCalled();
    component.save();
    expect(newsService.uploadCover).toHaveBeenCalledWith(42, file);
    expect(component.uploadingCover()).toBe(true);
    upload.next(undefined);
    upload.complete();
    expect(component.uploadingCover()).toBe(false);
    expect(component.hasUnsavedChanges()).toBe(false);
    expect(component.coverPreviewUrl()).toContain('/api/news/42/images/cover');
    expect(revoke).toHaveBeenCalledWith('blob:preview');
  });

  it('keeps the selected cover for retry if only the text was saved', () => {
    (component as any).applyNews(savedNews);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    newsService.uploadCover.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 413 })));
    component.uploadCover({ target: { files: [new File(['image'], 'capa.png', { type: 'image/png' })] } } as unknown as Event);
    component.save();
    expect(component.uploadingCover()).toBe(false);
    expect(component.coverPreviewUrl()).toBe('blob:preview');
    expect(component.errorMessage()).toContain('Texto salvo');
    component.save();
    expect(newsService.create).not.toHaveBeenCalled();
    expect(newsService.uploadCover).toHaveBeenCalledTimes(2);
  });

  it('removes a saved cover only when saving changes', () => {
    (component as any).applyNews(savedNews);
    component.removeCover();
    expect(newsService.removeCover).not.toHaveBeenCalled();
    component.save();
    expect(newsService.removeCover).toHaveBeenCalledWith(42);
    expect(component.news()?.cover_image_url).toBeNull();
  });
});
