// Compact menu and helper for downloading a learning module (saved or in-progress draft)
// as a styled PDF or Word (.docx) document.
import { Download, FileText } from 'lucide-react';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api.js';
import { toast } from './toast.jsx';
import { Button, Menu, MenuItem } from './ui.jsx';

export function moduleExportFilename(title, format) {
  const slug = String(title ?? '')
    .normalize('NFKD')
    .replace(/[^\w\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80) || 'module';
  return `${slug}.${format}`;
}

/**
 * Trigger a PDF or Word module download with toast feedback.
 * Pass `body` to POST unsaved draft overrides; omit to GET the saved module.
 */
export async function downloadModuleDocument({ path, body, format, title, includeAnswers }) {
  const fallback = moduleExportFilename(includeAnswers === false ? `${title || 'module'}-student` : title, format);
  const answerFlag = includeAnswers === false ? { includeAnswers: false } : {};
  try {
    if (body !== undefined) {
      await api.downloadPost(path, { ...body, format, ...answerFlag }, undefined, fallback);
    } else {
      await api.download(path, { format, ...answerFlag }, fallback);
    }
    return true;
  } catch (err) {
    toast.error(errorMessage(err));
    return false;
  }
}

export default function ModuleExportMenu({
  onExport,
  label = 'Download',
  pdfLabel = 'Download as PDF (.pdf)',
  docxLabel = 'Download as Word (.docx)',
  allowStudentCopy = false,
  variant = 'secondary',
  size = 'sm',
  align = 'right',
  disabled = false,
  className,
  ariaLabel,
  title,
}) {
  const [exporting, setExporting] = useState(null);

  const run = async (format, options) => {
    if (exporting || disabled) return;
    setExporting(format);
    try {
      await (options ? onExport(format, options) : onExport(format));
    } finally {
      setExporting(null);
    }
  };

  const busy = exporting !== null;
  return (
    <Menu
      align={align}
      className={className}
      trigger={({ toggle, props }) => (
        <Button
          variant={variant}
          size={size}
          icon={Download}
          loading={busy}
          disabled={disabled}
          onClick={toggle}
          aria-label={ariaLabel}
          title={title}
          {...props}
        >
          {busy ? `Preparing ${exporting === 'docx' ? 'Word' : 'PDF'}…` : label}
        </Button>
      )}
    >
      {allowStudentCopy ? (
        <>
          <MenuItem icon={FileText} disabled={busy} onClick={() => run('pdf', { includeAnswers: true })}>PDF (.pdf) — with answer key</MenuItem>
          <MenuItem icon={FileText} disabled={busy} onClick={() => run('docx', { includeAnswers: true })}>Word (.docx) — with answer key</MenuItem>
          <div className="my-1 border-t border-line" role="separator" />
          <MenuItem icon={FileText} disabled={busy} onClick={() => run('pdf', { includeAnswers: false })}>PDF (.pdf) — student copy</MenuItem>
          <MenuItem icon={FileText} disabled={busy} onClick={() => run('docx', { includeAnswers: false })}>Word (.docx) — student copy</MenuItem>
        </>
      ) : (
        <>
          <MenuItem icon={FileText} disabled={busy} onClick={() => run('pdf')}>{pdfLabel}</MenuItem>
          <MenuItem icon={FileText} disabled={busy} onClick={() => run('docx')}>{docxLabel}</MenuItem>
        </>
      )}
    </Menu>
  );
}
