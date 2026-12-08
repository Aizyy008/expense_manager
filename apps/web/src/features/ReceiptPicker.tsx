import { Camera, FileText, ImagePlus, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import { compressImage, validateFile } from '@/lib/images';
import { cn } from '@/components/ui';

export interface PickedFile {
  key: string;
  file: File;
  preview: string | null;
}

export function ReceiptPicker({
  files,
  onChange,
  max = 10,
  maxEdge = 1600,
  quality = 0.75,
  label = 'Receipts',
  allowPdf = true,
  single = false,
}: {
  files: PickedFile[];
  onChange: (files: PickedFile[]) => void;
  max?: number;
  maxEdge?: number;
  quality?: number;
  label?: string;
  allowPdf?: boolean;
  single?: boolean;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const filesRef = useRef(files);
  filesRef.current = files;

  useEffect(
    () => () => {
      for (const f of filesRef.current) if (f.preview) URL.revokeObjectURL(f.preview);
    },
    [],
  );

  const add = async (list: FileList | File[] | null) => {
    if (!list || !list.length) return;
    const incoming = Array.from(list);
    const room = (single ? 1 : max) - (single ? 0 : files.length);
    if (room <= 0) {
      toast.error(`You can attach up to ${max} files`);
      return;
    }
    setBusy(true);
    const next: PickedFile[] = [];
    for (const file of incoming.slice(0, room)) {
      const problem = validateFile(file, allowPdf);
      if (problem) {
        toast.error(problem);
        continue;
      }
      const prepared = await compressImage(file, maxEdge, quality);
      next.push({
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file: prepared,
        preview: prepared.type.startsWith('image/') ? URL.createObjectURL(prepared) : null,
      });
    }
    if (incoming.length > room) toast.error(`Only ${room} more file${room === 1 ? '' : 's'} can be attached`);
    setBusy(false);
    if (single) {
      for (const f of files) if (f.preview) URL.revokeObjectURL(f.preview);
      onChange(next.slice(0, 1));
    } else onChange([...files, ...next]);
  };

  const remove = (key: string) => {
    const f = files.find((x) => x.key === key);
    if (f?.preview) URL.revokeObjectURL(f.preview);
    onChange(files.filter((x) => x.key !== key));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void add(e.dataTransfer.files);
  };

  const accept = `image/jpeg,image/png,image/webp${allowPdf ? ',application/pdf' : ''}`;

  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-ink">{label}</p>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn('rounded-card border border-dashed p-3 transition-colors sm:p-4', dragging ? 'border-accent bg-accent-soft/50' : 'border-line-strong bg-page/60')}
      >
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <button
            type="button"
            onClick={() => cameraRef.current?.click()}
            className="flex h-12 items-center justify-center gap-2 rounded-control bg-card px-4 text-[15px] font-medium text-ink ring-1 ring-line hover:ring-accent sm:hidden"
          >
            <Camera className="h-5 w-5 text-accent" aria-hidden /> Take photo
          </button>
          <button
            type="button"
            onClick={() => uploadRef.current?.click()}
            className="flex h-12 items-center justify-center gap-2 rounded-control bg-card px-4 text-[15px] font-medium text-ink ring-1 ring-line hover:ring-accent"
          >
            <ImagePlus className="h-5 w-5 text-accent" aria-hidden /> Upload
          </button>
          <p className="col-span-2 hidden items-center text-sm text-muted sm:flex">
            or drag and drop {allowPdf ? 'images or PDF invoices' : 'images'} here
          </p>
        </div>
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
        <input ref={uploadRef} type="file" accept={accept} multiple={!single} className="hidden" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
        {(files.length > 0 || busy) && (
          <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
            {files.map((f) => (
              <li key={f.key} className="group relative aspect-square overflow-hidden rounded-xl border border-line bg-card">
                {f.preview ? (
                  <img src={f.preview} alt={f.file.name} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center">
                    <FileText className="h-6 w-6 text-muted" aria-hidden />
                    <span className="line-clamp-2 text-[11px] break-all text-muted">{f.file.name}</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => remove(f.key)}
                  className="absolute top-1 right-1 flex h-8 w-8 items-center justify-center rounded-full bg-scrim/70 text-white hover:bg-scrim"
                  aria-label={`Remove ${f.file.name}`}
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </li>
            ))}
            {busy && (
              <li className="flex aspect-square items-center justify-center rounded-xl border border-line bg-card">
                <Loader2 className="h-5 w-5 animate-spin text-muted" aria-label="Preparing image" />
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
