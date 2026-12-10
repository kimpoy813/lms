// Attachments: choosing files to upload, and listing files that can be opened or downloaded.
import { Download, File as FileIcon, FileArchive, FileImage, FileSpreadsheet, FileText, FileVideo, Paperclip, Presentation, RefreshCw, UploadCloud, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, fileUrl } from '../lib/api.js';
import { formatBytes } from '../lib/format.js';
import { toast } from './toast.jsx';
import { Button, cn, Spinner } from './ui.jsx';

const iconFor = (file) => {
  const ext = (file.extension ?? file.name?.split('.').pop() ?? '').toLowerCase().replace('.', '');
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return FileImage;
  if (['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'odt'].includes(ext)) return FileText;
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return FileSpreadsheet;
  if (['ppt', 'pptx', 'odp'].includes(ext)) return Presentation;
  if (['zip'].includes(ext)) return FileArchive;
  if (['mp4', 'webm', 'mp3', 'wav', 'm4a'].includes(ext)) return FileVideo;
  return FileIcon;
};
const previewable = (file) => /^(image\/|application\/pdf|video\/|audio\/|text\/plain)/.test(file.mimeType ?? '');

/** Files that were already uploaded: open in a new tab (when the browser can show them) or download. */
export function FileList({ files, onRemove, className, compact = false }) {
  if (!files?.length) return null;
  return (
    <ul className={cn('grid gap-2', !compact && 'sm:grid-cols-2', className)}>
      {files.map((f) => {
        const Icon = iconFor(f);
        return (
          <li key={f.id} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2">
            <Icon className="size-5 shrink-0 text-brand" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              {previewable(f)
                ? <a href={fileUrl(f.id)} target="_blank" rel="noopener noreferrer" className="block truncate text-sm font-medium text-ink hover:text-brand hover:underline">{f.name}</a>
                : <span className="block truncate text-sm font-medium text-ink">{f.name}</span>}
              <span className="block text-xs text-faint">{formatBytes(f.sizeBytes)}</span>
            </span>
            <a href={fileUrl(f.id, { inline: false })} download={f.name} className="grid size-8 shrink-0 place-items-center rounded-md text-faint hover:bg-raised hover:text-ink" aria-label={`Download ${f.name}`} title="Download"><Download className="size-4" /></a>
            {onRemove && <button type="button" onClick={() => onRemove(f)} className="grid size-8 shrink-0 place-items-center rounded-md text-faint hover:bg-bad-soft hover:text-bad" aria-label={`Remove ${f.name}`} title="Remove"><X className="size-4" /></button>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Upload control. `value` is the list of uploaded files ([{ id, name, sizeBytes, … }]);
 * `onChange` receives the new list. Files are uploaded immediately and attached when the form is saved.
 */
/** `onBrowse` is called just before the system's file chooser opens (a quiz with strict rules needs to know). */
export function FileUpload({ value = [], onChange, max = 10, accept, label = 'Add files', hint, compact = false, disabled = false, onBrowse }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  // Files the server did not take, kept here (not in the file chooser, which is usually closed by
  // then) so that one button can send them again without picking them all over.
  const [failed, setFailed] = useState([]);
  const [retrying, setRetrying] = useState(false);
  const room = max - value.length;

  const send = async (files, retrying) => {
    if (files.length === 0) return;
    if (retrying) setRetrying(true);
    else setBusy(true);
    try {
      const saved = await api.upload(files);
      onChange([...value, ...saved]);
      setFailed([]);
    } catch (err) {
      // Files are sent one at a time: keep the ones that were stored before the failure, and keep
      // the one that did not make it here, so that the person can send it again as it is.
      if (err.saved?.length) onChange([...value, ...err.saved]);
      const kept = err.fileName ? files.filter((file) => file.name === err.fileName).slice(0, 1) : files.filter((file) => !err.saved?.some((stored) => stored.name === file.name));
      setFailed(kept.slice(0, room));
      toast.error(err.message);
    } finally {
      setBusy(false);
      setRetrying(false);
    }
  };

  const add = (list) => {
    const files = [...list].slice(0, room);
    if (files.length === 0) return undefined;
    if (list.length > room) toast.warning(`Only ${max} file${max === 1 ? '' : 's'} can be attached.`);
    setFailed([]);
    return send(files, false);
  };

  return (
    <div>
      <FileList files={value} onRemove={disabled ? undefined : (f) => onChange(value.filter((x) => x.id !== f.id))} className="mb-2" compact={compact} />
      {/* The toast already announced the failure: this only keeps the file, and a way to send it again. */}
      {failed.length > 0 && !disabled && (
        <div role="group" aria-label="Files that were not uploaded" className="mb-2 flex flex-wrap items-center gap-3 rounded-xl border border-bad/25 bg-bad-soft px-3.5 py-2.5 text-sm">
          <span className="min-w-0 flex-1 text-ink">
            {failed.length === 1 ? `“${failed[0].name}” was not uploaded. The file is still here.` : `${failed.length} files were not uploaded. They are still here.`}
          </span>
          <Button variant="secondary" size="sm" icon={RefreshCw} loading={retrying} disabled={busy} onClick={() => send(failed, true)}>Try again</Button>
          <Button variant="ghost" size="sm" onClick={() => setFailed([])}>Dismiss</Button>
        </div>
      )}
      {room > 0 && !disabled && (
        <button type="button" onClick={() => { onBrowse?.(); input.current?.click(); }} disabled={busy}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
          className={cn('flex w-full items-center justify-center gap-2.5 rounded-xl border border-dashed text-sm font-medium transition-colors', compact ? 'px-3 py-2.5' : 'flex-col px-4 py-6', over ? 'border-brand bg-brand-soft text-brand' : 'border-line-strong text-soft hover:border-brand hover:text-brand')}>
          {busy ? <Spinner className="size-5" label="Uploading" /> : compact ? <Paperclip className="size-4" aria-hidden="true" /> : <UploadCloud className="size-6" aria-hidden="true" />}
          <span>{busy ? 'Uploading…' : label}</span>
          {!compact && <span className="text-xs font-normal text-faint">{hint ?? 'Drop files here or click to browse · PDF, Office documents, images, ZIP'}</span>}
        </button>
      )}
      <input ref={input} type="file" hidden multiple={max > 1} accept={accept} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
    </div>
  );
}
