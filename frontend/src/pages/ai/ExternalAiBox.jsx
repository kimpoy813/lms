// Shared "Use any external AI" panel used across AI Studio (Module, Quiz/Exam, Assignment).
// Supports copy-ready prompt with size/truncation info, stale-prompt refresh, always-accessible
// direct paste (when returning from an earlier session), clipboard paste, live JSON preview, and
// detailed validation diagnostics from the server.
import { ClipboardPaste, Copy, Download, RefreshCw, X } from 'lucide-react';
import { useMemo } from 'react';
import { toast } from '../../components/toast.jsx';
import { Alert, Badge, Button, Field, Textarea } from '../../components/ui.jsx';
import { copyToClipboard, downloadTextFile, formatPromptSize, inspectPastedResponse, readFromClipboard } from '../../lib/externalAi.js';

export default function ExternalAiBox({
  kind,
  description,
  prompt,
  promptMeta = null,
  stale = false,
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
  promptHint,
  pasteHint,
  promptRows = 9,
  pasteRows = 8,
  downloadFilename = 'prompt.txt',
  submitLabel,
  submitIcon,
  submitDisabled = false,
  submitting = false,
  submittingLabel = 'Importing response…',
  onSubmit,
}) {
  const inspection = useMemo(() => inspectPastedResponse(pasted, kind), [pasted, kind]);
  const truncatedRefs = useMemo(
    () => (Array.isArray(promptMeta?.references) ? promptMeta.references.filter((r) => r.truncated) : []),
    [promptMeta],
  );
  const copyPrompt = async () => {
    const ok = await copyToClipboard(prompt);
    if (ok) toast.success('Prompt copied.');
    else toast.error('Could not copy automatically. Select the prompt and copy it manually.');
  };
  const pasteClipboard = async () => {
    const clip = await readFromClipboard();
    if (clip) {
      onPastedChange(clip);
    } else {
      toast.error('Could not read clipboard automatically. Click the box and press Ctrl+V (or Cmd+V).');
    }
  };
  const visible = Boolean(prompt || showPaste);

  return (
    <div className="mt-6 border-t border-line pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-ink">Use any external AI</p>
            {prompt && <Badge tone="neutral">{formatPromptSize(prompt)}</Badge>}
          </div>
          <p className="text-sm text-faint">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {prompt && (
            <>
              <Button type="button" size="sm" variant="secondary" icon={Copy} onClick={copyPrompt}>Copy prompt</Button>
              <Button type="button" size="sm" variant="ghost" icon={Download} onClick={() => downloadTextFile(downloadFilename, prompt)}>Download .txt</Button>
            </>
          )}
          {!prompt && (
            <Button type="button" size="sm" variant="secondary" icon={ClipboardPaste} onClick={() => onTogglePaste(!showPaste)}>
              {showPaste ? 'Hide paste box' : 'I already have a response'}
            </Button>
          )}
        </div>
      </div>

      {error && (
        <Alert tone="bad" className="mt-3">
          <p>{error}</p>
          {issues.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs">
              {issues.map((issue, idx) => <li key={`${idx}-${issue}`}>{issue}</li>)}
            </ul>
          )}
        </Alert>
      )}

      {visible ? (
        <div className="mt-4 space-y-4">
          {prompt && stale && (
            <Alert
              tone="warn"
              action={onRefreshPrompt ? (
                <Button type="button" size="sm" variant="secondary" icon={RefreshCw} loading={refreshing} disabled={!canRefresh} onClick={onRefreshPrompt}>
                  Refresh prompt
                </Button>
              ) : null}
            >
              The settings above changed since this prompt was built. Refresh the prompt if you want it to match your latest edits, or paste the reply for the previous prompt below.
            </Alert>
          )}

          {prompt && promptMeta?.referenceShortened && (
            <Alert tone="info" title="Reference text was shortened to fit the prompt budget">
              {truncatedRefs.length > 0
                ? truncatedRefs.map((r) => `${r.name} (${r.extractedChars.toLocaleString()} of ${r.originalChars.toLocaleString()} chars)`).join(', ')
                : 'One or more reference files were trimmed.'}{' '}
              You can also attach the original files directly inside ChatGPT, Claude, or Gemini alongside the prompt.
            </Alert>
          )}

          {prompt && (
            <Field label="1. Prompt for your AI" hint={promptHint}>
              <Textarea rows={promptRows} value={prompt} readOnly className="font-mono text-xs" />
            </Field>
          )}

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink">{prompt ? '2. Paste the AI response' : 'Paste the AI response'}</span>
              <div className="flex items-center gap-1.5">
                <Button type="button" size="sm" variant="ghost" icon={ClipboardPaste} onClick={pasteClipboard}>Paste from clipboard</Button>
                {pasted && <Button type="button" size="sm" variant="ghost" icon={X} onClick={() => onPastedChange('')}>Clear</Button>}
              </div>
            </div>
            <Textarea
              rows={pasteRows}
              value={pasted}
              onChange={(e) => onPastedChange(e.target.value)}
              maxLength={maxLength}
              className="font-mono text-xs"
              placeholder="Paste the AI's JSON response here..."
            />
            {pasteHint && <p className="text-xs text-faint">{pasteHint}</p>}
            {inspection.label && (
              <p
                role="status"
                aria-live="polite"
                className={`text-xs font-medium ${inspection.tone === 'ok' ? 'text-ok' : inspection.tone === 'warn' ? 'text-warn' : 'text-soft'}`}
              >
                {inspection.label}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            {submitting && <span className="text-sm text-soft" role="status">{submittingLabel}</span>}
            <Button type="button" icon={submitIcon} loading={submitting} disabled={submitDisabled} onClick={onSubmit}>{submitLabel}</Button>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-sm text-faint">
          Fill in the details above and click <span className="font-medium text-ink">Get prompt for external AI</span>, or click <span className="font-medium text-ink">I already have a response</span> to paste one directly.
        </p>
      )}
    </div>
  );
}
