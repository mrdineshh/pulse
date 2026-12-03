import { useRef, useState } from 'react';
import { appConfirm } from '../../components/ConfirmHost';
import { FileText, Image as ImageIcon, Paperclip, Trash2, Upload } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { fmtDate } from '../../lib/utils/dates';
import { useRemoveAttachment, useTaskAttachments, useUploadAttachment } from './hooks';
import { useSessionStore } from '../../lib/auth/session-store';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { FirstName } from '../../components/ui/FirstName';

const MAX_BYTES = 25 * 1024 * 1024;

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Files attached to a task: upload (assignee / creator / manager), download, and remove. */
export function AttachmentsWidget({
  taskId,
  canUpload,
  isManager,
}: {
  taskId: string;
  canUpload: boolean;
  isManager: boolean;
}) {
  const { data: attachments, isLoading } = useTaskAttachments(taskId);
  const upload = useUploadAttachment(taskId);
  const remove = useRemoveAttachment(taskId);
  const currentUserId = useSessionStore((s) => s.currentUser?.id);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  async function handleFiles(files: FileList | File[] | null) {
    if (!files) return;
    for (const file of Array.from(files)) {
      if (file.size > MAX_BYTES) {
        toast.error(`“${file.name}” is larger than 25 MB.`);
        continue;
      }
      try {
        await upload.mutateAsync(file);
      } catch {
        // surfaced by the global mutation error toast
      }
    }
    if (inputRef.current) inputRef.current.value = '';
  }

  return (
    <div className="neu-card">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-2 border-slate-600 bg-[var(--surface)] text-[color:var(--ink-2)] ">
            <Paperclip className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[color:var(--ink)]">Attachments</h2>
              {attachments && attachments.length > 0 && (
                <span className="rounded-full bg-[var(--surface)] border-2 border-slate-500 px-2 text-[10px] font-bold text-[color:var(--ink-2)]">
                  {attachments.length}
                </span>
              )}
            </div>
            <p className="text-[11px] text-[color:var(--ink-3)]">Specs, mock-ups, deliverables · up to 25 MB each</p>
          </div>
        </div>
        {canUpload && (
          <>
            <input
              ref={inputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => void handleFiles(e.target.files)}
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={upload.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-blue-600 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50  transition-all disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              {upload.isPending ? 'Uploading…' : 'Upload file'}
            </button>
          </>
        )}
      </div>

      <div
        onDragOver={(e) => {
          if (!canUpload) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          if (!canUpload) return;
          e.preventDefault();
          setDragging(false);
          void handleFiles(e.dataTransfer.files);
        }}
        className={`rounded-lg transition-colors ${dragging ? 'ring-2 ring-blue-500 bg-blue-50/40 dark:bg-blue-950/20' : ''}`}
      >
        {isLoading && <ContentLoader compact />}
        {!isLoading && (attachments?.length ?? 0) === 0 && (
          <p className="text-sm text-[color:var(--ink-3)]">
            {canUpload ? 'No files yet — upload one or drop it here.' : 'No files attached.'}
          </p>
        )}
        <ul className="space-y-1.5">
          {attachments?.map((a) => {
            const isImage = a.mime_type.startsWith('image/');
            const canRemove = isManager || a.uploaded_by?.id === currentUserId;
            return (
              <li
                key={a.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-[color:var(--line)] bg-[var(--surface)] px-3 py-2"
              >
                <a
                  href={apiClient.resolveUrl(a.download_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium text-[color:var(--ink)] hover:text-blue-600 dark:hover:text-blue-400 hover:underline"
                >
                  {isImage ? <ImageIcon className="w-4 h-4 shrink-0 text-purple-500" /> : <FileText className="w-4 h-4 shrink-0 text-[color:var(--ink-3)]" />}
                  <span className="min-w-0 break-words">{a.file_name}</span>
                </a>
                <div className="flex shrink-0 items-center gap-3 whitespace-nowrap text-[11px] text-[color:var(--ink-3)]">
                  <span>{fmtSize(a.size_bytes)}</span>
                  <span className="hidden sm:inline">
                    {a.uploaded_by?.full_name ? <><FirstName name={a.uploaded_by.full_name} /> · </> : ''}
                    {fmtDate(a.created_at)}
                  </span>
                  {canRemove && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (await appConfirm({ title: 'Remove this file?', message: `“${a.file_name}” will be removed from the task.`, confirmLabel: 'Remove', variant: 'danger' })) remove.mutate(a.id);
                      }}
                      disabled={remove.isPending}
                      className="rounded p-1 text-[color:var(--ink-3)] hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40"
                      title="Remove attachment"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
