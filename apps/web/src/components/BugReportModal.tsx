import { useRef, useState } from 'react';
import { X, Bug, Send, ImageIcon, Trash2 } from 'lucide-react';
import { useSubmitBugReport } from '../features/tasks/hooks';
import { Portal } from '../components/ui/Portal';

interface BugReportModalProps {
  onClose: () => void;
}

const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_SIZE_BYTES = 2 * 1024 * 1024; // 2MB

export function BugReportModal({ onClose }: BugReportModalProps) {
  const [description, setDescription] = useState('');
  const [screenshotBase64, setScreenshotBase64] = useState<string | null>(null);
  const [screenshotPreview, setScreenshotPreview] = useState<string | null>(null);
  const [screenshotName, setScreenshotName] = useState<string>('');
  const [imageError, setImageError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submitBugReport = useSubmitBugReport();

  function handleImageSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImageError(null);
    if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      setImageError('Only images are supported (JPEG, PNG, WebP, GIF).');
      return;
    }
    if (file.size > MAX_SIZE_BYTES) {
      setImageError('Image is too large. Please upload an image under 2MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1]; // strip "data:image/...;base64,"
      setScreenshotBase64(base64 ?? null);
      setScreenshotPreview(dataUrl);
      setScreenshotName(file.name);
    };
    reader.readAsDataURL(file);
  }

  function removeImage() {
    setScreenshotBase64(null);
    setScreenshotPreview(null);
    setScreenshotName('');
    setImageError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim() || description.trim().length < 10) return;
    const pageUrl = window.location.href;
    await submitBugReport.mutateAsync({
      description: description.trim(),
      pageUrl,
      screenshotBase64: screenshotBase64 ?? undefined,
    });
    setDescription('');
    removeImage();
    onClose();
  }

  return (
    <Portal><div className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fade-in" style={{ background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(6px)' }}>
      <div className="w-full max-w-lg rounded-2xl p-6 animate-pop-in max-h-[92vh] overflow-y-auto" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}>
        <div className="flex items-start justify-between gap-3 mb-5">
          <div className="flex items-center gap-3">
            <span className="icon-box"><Bug className="w-5 h-5" /></span>
            <div>
              <h3 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Report a bug</h3>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Your current page is included.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="nav-icon-btn !w-8 !h-8 shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="section-label">Describe the issue <span className="text-red-500">*</span></label>
            <textarea
              rows={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What went wrong? What did you expect to happen? Include any steps to reproduce the issue…"
              required
              minLength={10}
              className="neu-input resize-none !rounded-2xl"
            />
          </div>

          <div>
            <label className="section-label">Screenshot <span className="font-normal normal-case" style={{ color: 'var(--text-faint)' }}>(optional)</span></label>
            {screenshotPreview ? (
              <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--line)' }}>
                <img src={screenshotPreview} alt="Screenshot preview" className="w-full max-h-40 object-contain" style={{ background: 'var(--neu-card)' }} />
                <div className="px-3 py-2 flex items-center justify-between" style={{ background: 'var(--neu-card)' }}>
                  <span className="text-xs min-w-0 break-words" style={{ color: 'var(--text-muted)' }}>{screenshotName}</span>
                  <button type="button" onClick={removeImage} className="inline-flex items-center gap-1 text-xs font-bold text-red-600 hover:underline shrink-0">
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full flex flex-col items-center justify-center gap-1.5 !rounded-2xl py-5 text-sm transition-colors hover:border-[var(--brand)]"
                style={{ border: '1.5px dashed var(--line)', color: 'var(--text-muted)', background: 'var(--neu-card)' }}
              >
                <ImageIcon className="w-5 h-5" />
                <span className="font-semibold">Click to upload a screenshot</span>
                <span className="text-xs" style={{ color: 'var(--text-faint)' }}>JPEG, PNG, WebP, GIF · max 2MB</span>
              </button>
            )}
            <input ref={fileInputRef} type="file" accept={ACCEPTED_IMAGE_TYPES.join(',')} className="hidden" onChange={handleImageSelected} />
            {imageError && <p className="mt-1 text-xs text-red-600">{imageError}</p>}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button type="button" onClick={onClose} className="btn-neu">Cancel</button>
            <button type="submit" disabled={submitBugReport.isPending || description.trim().length < 10} className="btn-primary gap-2 disabled:opacity-50">
              <Send className="w-4 h-4" />
              {submitBugReport.isPending ? 'Submitting…' : 'Submit report'}
            </button>
          </div>
        </form>
      </div>
    </div></Portal>
  );
}
