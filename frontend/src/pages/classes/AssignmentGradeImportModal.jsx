import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { Alert, Button, Modal } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { formatScore, plural } from '../../lib/format.js';
import { gradeImportTemplate, parseGradeImport } from './assignmentGradeImport.js';

function downloadTemplate(students, rubric) {
  const blob = new Blob([`\ufeff${gradeImportTemplate(students, rubric)}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'assignment-scores-template.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function plainFeedbackHtml(value) {
  if (!value) return undefined;
  const safe = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  return `<p>${safe.replace(/\r?\n/g, '<br>')}</p>`;
}

export default function AssignmentGradeImportModal({ assignment, students, invalidate, onClose }) {
  const queryClient = useQueryClient();
  const fileRef = useRef(null);
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [fileError, setFileError] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [progress, setProgress] = useState(null);
  const [finished, setFinished] = useState(false);
  const [allowRegrade, setAllowRegrade] = useState(false);
  const rubric = assignment.rubric ?? null;
  const parsed = useMemo(() => csv ? parseGradeImport(csv, students, assignment.points, rubric) : { rows: [], errors: [] }, [csv, students, assignment.points, rubric]);
  const rowsToReplace = parsed.rows.filter((row) => row.alreadyGraded);
  const returnedToReplace = rowsToReplace.filter((row) => row.wasReturned).length;
  const requiresRegrade = rowsToReplace.length > 0;
  const canSave = parsed.rows.length > 0 && parsed.errors.length === 0 && (!requiresRegrade || allowRegrade);

  const chooseFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setAllowRegrade(false);
    if (file.size > 2 * 1024 * 1024) {
      setCsv(''); setFileName(''); setFileError('The CSV is too large. Choose a file under 2 MB.');
      return;
    }
    try {
      setCsv(await file.text());
      setFileName(file.name);
      setFileError('');
      setProgress(null);
      setFinished(false);
    } catch {
      setCsv(''); setFileName(''); setFileError('This file could not be read. Save it as a UTF-8 CSV and try again.');
    }
  };

  const importScores = async () => {
    if (!parsed.rows.length || parsed.errors.length || isImporting) return;
    setIsImporting(true);
    setProgress({ done: 0, total: parsed.rows.length, saved: 0, failed: [] });
    const result = { done: 0, total: parsed.rows.length, saved: 0, failed: [] };
    for (const row of parsed.rows) {
      try {
        await api.put(`/assignments/${assignment.id}/submissions/${row.studentId}/grade`, {
          ...(row.rubricScores ? { rubricScores: row.rubricScores } : { score: row.score }),
          ...(row.feedback ? { feedback: plainFeedbackHtml(row.feedback) } : {}),
          return: false,
        });
        result.saved += 1;
      } catch (error) {
        result.failed.push({ name: row.studentName, message: error.message || 'Could not save this score.' });
      }
      result.done += 1;
      setProgress({ ...result, failed: [...result.failed] });
    }
    await Promise.all(invalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    setIsImporting(false);
    setFinished(true);
  };

  const footer = finished ? (
    <Button icon={CheckCircle2} onClick={onClose}>Done</Button>
  ) : (
    <>
      {!isImporting && <Button variant="secondary" onClick={onClose}>Cancel</Button>}
      <Button icon={Upload} loading={isImporting} disabled={!canSave} onClick={importScores}>
        {isImporting ? `Saving ${progress?.done ?? 0} of ${progress?.total ?? parsed.rows.length}…` : `${requiresRegrade ? 'Save and replace' : 'Save'} ${parsed.rows.length ? plural(parsed.rows.length, 'score') : 'scores'}`}
      </Button>
    </>
  );

  return (
    <Modal open onClose={onClose} dismissible={!isImporting} size="lg" title="Import assignment scores"
      description={`Upload a CSV of scores for “${assignment.title}” (out of ${formatScore(assignment.points)}).`} footer={footer}>
      <div className="space-y-4">
        <Alert tone="info">
          Download the template, give it and the answer files to your AI, and ask it to fill in the score fields while keeping each student ID and column header unchanged. {rubric ? 'Fill every rubric criterion column; the assignment total is calculated automatically.' : 'Fill the score column.'} Then upload its CSV here. Scores are checked first and saved as private grades; review them before returning them to students. Use only AI services your school approves—the template includes student names and may include student numbers.
        </Alert>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={Download} onClick={() => downloadTemplate(students, rubric)}>Download CSV template</Button>
          <Button variant="secondary" size="sm" icon={FileSpreadsheet} onClick={() => fileRef.current?.click()} disabled={isImporting}>Choose completed CSV</Button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={chooseFile} />
          {fileName && <span className="max-w-full truncate text-xs text-soft">{fileName}</span>}
        </div>
        {fileError && <Alert tone="bad">{fileError}</Alert>}
        {csv && !finished && (
          <>
            {parsed.errors.length > 0 ? (
              <Alert tone="bad"><p className="font-medium">Fix these CSV issues before saving:</p><ul className="mt-1 list-inside list-disc">{parsed.errors.slice(0, 12).map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}</ul>{parsed.errors.length > 12 && <p className="mt-1">And {parsed.errors.length - 12} more issue(s).</p>}</Alert>
            ) : requiresRegrade ? (
              <Alert tone="warn">
                <p>{plural(rowsToReplace.length, 'student')} already {rowsToReplace.length === 1 ? 'has' : 'have'} a saved grade. Importing will replace {rowsToReplace.length === 1 ? 'it' : 'those grades'}{returnedToReplace ? `; ${plural(returnedToReplace, 'returned grade')} may notify the student when changed` : ''}.</p>
                <label className="mt-2 flex cursor-pointer items-start gap-2 text-sm">
                  <input type="checkbox" checked={allowRegrade} onChange={(event) => setAllowRegrade(event.target.checked)} className="mt-0.5 accent-current" />
                  <span>I reviewed these rows and want to update the existing grades.</span>
                </label>
              </Alert>
            ) : (
              <Alert tone="ok">Ready to save {plural(parsed.rows.length, 'score')} as private grades.</Alert>
            )}
            {parsed.rows.length > 0 && (
              <div className="max-h-64 overflow-auto rounded-xl border border-line">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-raised text-xs text-faint"><tr><th className="px-3 py-2 font-medium">Student</th><th className="px-3 py-2 font-medium">Status</th>{rubric ? rubric.criteria.map((criterion) => <th key={criterion.id} className="px-3 py-2 font-medium">{criterion.title} / {formatScore(criterion.maxPoints)}</th>) : <th className="px-3 py-2 font-medium">Score</th>}{rubric && <th className="px-3 py-2 font-medium">Total</th>}<th className="px-3 py-2 font-medium">Feedback</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {parsed.rows.map((row) => <tr key={row.studentId}>
                      <td className="px-3 py-2 font-medium text-ink">{row.studentName}</td>
                      <td className="px-3 py-2 text-xs text-soft">{row.wasReturned ? 'Returned — will update' : row.alreadyGraded ? 'Graded — will replace' : 'New grade'}</td>
                      {rubric ? rubric.criteria.map((criterion) => <td key={criterion.id} className="px-3 py-2 tabular-nums" title={row.rubricScores[criterion.id].comment || undefined}>{formatScore(row.rubricScores[criterion.id].points)}</td>) : <td className="px-3 py-2 tabular-nums">{formatScore(row.score)} / {formatScore(assignment.points)}</td>}
                      {rubric && <td className="px-3 py-2 tabular-nums">{formatScore(row.score)} / {formatScore(assignment.points)}</td>}
                      <td className="max-w-64 truncate px-3 py-2 text-soft">{row.feedback || '—'}</td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        {isImporting && progress && <p className="text-sm text-soft" role="status">Saved {progress.saved} of {progress.done} processed…</p>}
        {finished && progress && (
          <div className="space-y-2">
            <Alert tone={progress.failed.length ? 'warn' : 'ok'}>
              Saved {plural(progress.saved, 'grade')}{progress.failed.length ? `; ${progress.failed.length} could not be saved.` : '.'} These grades have not been returned to students.
            </Alert>
            {progress.failed.length > 0 && <ul className="list-inside list-disc text-sm text-bad">{progress.failed.map((item, index) => <li key={`${item.name}-${index}`}>{item.name}: {item.message}</li>)}</ul>}
          </div>
        )}
      </div>
    </Modal>
  );
}
