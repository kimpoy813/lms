// Compact prompt-and-paste workflow for using an AI service outside Discenda.
import { ChevronDown, ClipboardPaste, Copy, Download, Eye, EyeOff, RefreshCw, Sparkles, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from '../../components/toast.jsx';
import { Alert, Badge, Button, Textarea } from '../../components/ui.jsx';
import { copyToClipboard, downloadTextFile, formatPromptSize, inspectPastedResponse, readFromClipboard } from '../../lib/externalAi.js';

export default function ExternalAiBox({
  kind,
  prompt,
  promptMeta = null,
  stale = false,
  open = false,
  onOpenChange,
  onGeneratePrompt,
  onRefreshPrompt,
  refreshing = false,
  canRefresh = true,
  pasted,
  onPastedChange,
  showPaste,
  onTogglePaste,
  error = null,
  issues = [],
  maxLength = 300_000,
  pasteRows = 7,
  downloadFilename = 'prompt.txt',
  submitLabel,
  submitIcon,
  submitDisabled = false,
  submitting = false,
  onSubmit,
}) {
  const [showPrompt, setShowPrompt] = useState(false);
  const inspection = useMemo(() => inspectPastedResponse(pasted, kind), [pasted, kind]);
  const truncatedRefs = useMemo(
    () => (Array.isArray(promptMeta?.references) ? promptMeta.references.filter((ref) => ref.truncated) : []),
    [promptMeta],
  );


  const copyPrompt = async () => {
    const ok = await copyToClipboard(prompt);
    if (ok) toast.success('Prompt copied.');
    else toast.error('Could not copy automatically. Select the prompt and copy it manually.');
  };
  const pasteClipboard = async () => {
    const clip = await readFromClipboard();
    if (clip) onPastedChange(clip);
    else toast.error('Could not read clipboard. Click the box and press Ctrl+V (or Cmd+V).');
  };

  return (
    <section className="mt-5 border-t border-line pt-3">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onOpenChange?.(!open)}
          className="flex items-center gap-2 rounded-lg py-2 text-left text-sm font-medium text-ink hover:text-brand"
        >
          <Sparkles className="size-4 text-brand" aria-hidden="true" />
          <span>Use external AI</span>
          <ChevronDown className="size-4 text-faint transition-transform" style={{ transform: open ? 'rotate(180deg)' : undefined }} aria-hidden="true" />
        </button>
        <span className="text-xs text-faint">{prompt ? 'Prompt ready' : showPaste ? 'Paste response' : null}</span>
      </div>

      {open && (
        <div className="space-y-3 pb-1 pt-2">
          {error && (
            <Alert tone="bad">
              <p>{error}</p>
              {issues.length > 0 && (
                <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs">
                  {issues.map((issue, idx) => <li key={`${idx}-${issue}`}>{issue}</li>)}
                </ul>
              )}
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {prompt ? (
              <>
                <Button type="button" size="sm" variant="secondary" icon={Copy} onClick={copyPrompt}>Copy prompt</Button>
                <Button type="button" size="sm" variant="ghost" icon={Download} onClick={() => downloadTextFile(downloadFilename, prompt)}>Download</Button>
                <Button type="button" size="sm" variant="ghost" icon={showPrompt ? EyeOff : Eye} onClick={() => setShowPrompt((value) => !value)}>
                  {showPrompt ? 'Hide prompt' : 'View prompt'}
                </Button>
                {stale && (
                  <Button type="button" size="sm" variant="ghost" icon={RefreshCw} loading={refreshing} disabled={!canRefresh} onClick={onRefreshPrompt}>
                    Refresh prompt
                  </Button>
                )}
              </>
            ) : (
              <Button type="button" size="sm" variant="secondary" icon={Copy} loading={refreshing} disabled={!canRefresh} onClick={onGeneratePrompt}>
                Get prompt for external AI
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" icon={showPaste ? X : ClipboardPaste} onClick={() => onTogglePaste(!showPaste)}>
              {showPaste ? 'Hide response' : 'I already have a response'}
            </Button>
          </div>

          {prompt && stale && <p className="text-xs text-warn">Form settings changed. Refresh to sync the prompt.</p>}
          {promptMeta?.referenceShortened && (
            <p className="text-xs text-warn">
              Reference text shortened{truncatedRefs.length > 0 ? `: ${truncatedRefs.map((ref) => ref.name).join(', ')}` : ''}.
            </p>
          )}

          {prompt && showPrompt && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs text-faint">
                <span>Prompt</span>
                <Badge>{formatPromptSize(prompt)}</Badge>
                {promptMeta?.estimatedTokens && <span>{promptMeta.estimatedTokens.toLocaleString()} tokens</span>}
              </div>
              <Textarea rows={8} value={prompt} readOnly className="font-mono text-xs" aria-label="Prompt for external AI" />
            </div>
          )}

          {showPaste && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-sm font-medium text-ink" htmlFor="external-ai-response">AI response</label>
                <div className="flex items-center gap-1">
                  <Button type="button" size="sm" variant="ghost" icon={ClipboardPaste} onClick={pasteClipboard}>Paste</Button>
                  {pasted && <Button type="button" size="sm" variant="ghost" icon={X} onClick={() => onPastedChange('')}>Clear</Button>}
                </div>
              </div>
              <Textarea
                id="external-ai-response"
                rows={pasteRows}
                value={pasted}
                onChange={(event) => onPastedChange(event.target.value)}
                maxLength={maxLength}
                className="font-mono text-xs"
                placeholder="Paste the AI response here…"
              />
              {inspection.label && (
                <p role="status" aria-live="polite" className={`text-xs font-medium ${inspection.tone === 'ok' ? 'text-ok' : inspection.tone === 'warn' ? 'text-warn' : 'text-soft'}`}>
                  {inspection.label}
                </p>
              )}
              <div className="flex justify-end">
                <Button type="button" icon={submitIcon} loading={submitting} disabled={submitDisabled} onClick={onSubmit}>{submitLabel}</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
