import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, Loader2, Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Attachment } from '@grantly/shared';
import { api } from '@/lib/api';

interface Link {
  url: string;
  fileName: string;
  mimeType: string;
}

export function useFileLink(kind: 'attachments' | 'files', id: string | null) {
  return useQuery({
    queryKey: ['link', kind, id],
    queryFn: () => api.get<Link>(`/${kind}/${id}/link`),
    enabled: Boolean(id),
    staleTime: 4 * 60 * 1000,
    gcTime: 4 * 60 * 1000,
  });
}

export function ReceiptViewer({ items, index, onClose, onIndex, kind = 'attachments' }: { items: Pick<Attachment, 'id' | 'fileName' | 'mimeType'>[]; index: number; onClose: () => void; onIndex: (i: number) => void; kind?: 'attachments' | 'files' }) {
  const item = items[index];
  const link = useFileLink(kind, item?.id ?? null);
  const [zoom, setZoom] = useState(1);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => setZoom(1), [index]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && index < items.length - 1) onIndex(index + 1);
      if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(4, z + 0.5));
      if (e.key === '-') setZoom((z) => Math.max(1, z - 0.5));
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      prev?.focus?.();
    };
  }, [index, items.length, onClose, onIndex]);

  if (!item) return null;
  const isPdf = (link.data?.mimeType ?? item.mimeType) === 'application/pdf';
  const btn = 'flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-30';

  return createPortal(
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/95" role="dialog" aria-modal="true" aria-label={`Receipt ${index + 1} of ${items.length}`}>
      <div className="flex items-center gap-2 p-3 text-white">
        <button ref={closeRef} type="button" onClick={onClose} className={btn} aria-label="Close viewer">
          <X className="h-5 w-5" aria-hidden />
        </button>
        <p className="min-w-0 flex-1 truncate text-sm">
          {item.fileName} <span className="text-white/60">· {index + 1} of {items.length}</span>
        </p>
        {!isPdf && (
          <>
            <button type="button" className={btn} onClick={() => setZoom((z) => Math.max(1, z - 0.5))} disabled={zoom <= 1} aria-label="Zoom out">
              <Minus className="h-5 w-5" aria-hidden />
            </button>
            <button type="button" className={btn} onClick={() => setZoom((z) => Math.min(4, z + 0.5))} disabled={zoom >= 4} aria-label="Zoom in">
              <Plus className="h-5 w-5" aria-hidden />
            </button>
          </>
        )}
        {link.data && (
          <a href={link.data.url} target="_blank" rel="noopener noreferrer" className={btn} aria-label="Open original">
            <Download className="h-5 w-5" aria-hidden />
          </a>
        )}
      </div>
      <div className="relative flex-1 overflow-auto">
        {link.isLoading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-white/70" aria-label="Loading receipt" />
          </div>
        )}
        {link.isError && <p className="p-8 text-center text-white">This receipt could not be loaded. Please try again.</p>}
        {link.data &&
          (isPdf ? (
            <iframe src={link.data.url} title={item.fileName} className="h-full w-full bg-white" />
          ) : (
            <div className="flex min-h-full min-w-full items-center justify-center p-4" onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2.5))}>
              <img
                src={link.data.url}
                alt={item.fileName}
                className="max-w-none select-none"
                style={{ width: zoom === 1 ? 'auto' : `${zoom * 100}%`, maxWidth: zoom === 1 ? '100%' : 'none', maxHeight: zoom === 1 ? '100%' : 'none' }}
                draggable={false}
              />
            </div>
          ))}
      </div>
      {items.length > 1 && (
        <div className="flex items-center justify-center gap-4 p-3">
          <button type="button" className={btn} onClick={() => onIndex(index - 1)} disabled={index === 0} aria-label="Previous receipt">
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" className={btn} onClick={() => onIndex(index + 1)} disabled={index === items.length - 1} aria-label="Next receipt">
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}

export function Thumb({ kind = 'attachments', item, onOpen, onRemove }: { kind?: 'attachments' | 'files'; item: Pick<Attachment, 'id' | 'fileName' | 'mimeType'>; onOpen: () => void; onRemove?: () => void }) {
  const link = useFileLink(kind, item.mimeType.startsWith('image/') ? item.id : null);
  return (
    <div className="group relative aspect-square overflow-hidden rounded-xl border border-line bg-page">
      <button type="button" onClick={onOpen} className="h-full w-full" aria-label={`Open ${item.fileName}`}>
        {item.mimeType.startsWith('image/') ? (
          link.data ? (
            <img src={link.data.url} alt="" className="h-full w-full object-cover" loading="lazy" />
          ) : (
            <span className="flex h-full w-full items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-muted" aria-hidden />
            </span>
          )
        ) : (
          <span className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center text-xs text-muted">
            <span className="rounded bg-danger-soft px-1.5 py-0.5 text-[10px] font-bold text-danger">PDF</span>
            <span className="line-clamp-2 break-all">{item.fileName}</span>
          </span>
        )}
      </button>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="absolute top-1 right-1 flex h-8 w-8 items-center justify-center rounded-full bg-scrim/70 text-white hover:bg-scrim"
          aria-label={`Remove ${item.fileName}`}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
