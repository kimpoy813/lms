// Administration → Academic catalogue → the spreadsheet round trip.
//
// The office downloads the template (filled with what the school already has), fills it in, and
// uploads it here. Nothing is saved at that point: the page first shows every change the file
// would make — and every row that cannot be used, with its reason — and the administrator chooses
// whether to apply it. Applying is one transaction: all of it, or none.
import { useRef, useState } from 'react';
import { Alert, Badge, Button, Card, CardHeader, Select, Table, Td, Th, Tr } from '../../components/ui.jsx';
import { api, errorMessage } from '../../lib/api.js';
import { plural } from '../../lib/format.js';
import { useAction } from '../../lib/query.js';
import { useAuth } from '../../auth/AuthContext.jsx';

const MAX_BYTES = 4 * 1024 * 1024;

/** A File's bytes as base64 (a data URL's tail is the base64 of the whole file). */
function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`“${file.name}” could not be read. Choose it again.`));
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]*;base64,/, ''));
    reader.readAsDataURL(file);
  });
}

const ACTION_TONE = { create: 'ok', update: 'brand', skip: 'warn', saved: 'ok' };
const ACTION_LABEL = { create: 'New', update: 'Update', skip: 'Skipped', saved: 'Saved' };

export function TemplateCard() {
  const { platform, school, schools } = useAuth();
  const [report, setReport] = useState(null);
  const [request, setRequest] = useState(null);
  const [error, setError] = useState(null);
  const [target, setTarget] = useState(school?.id ?? '');
  const [reading, setReading] = useState(false);
  const inputRef = useRef(null);

  const download = useAction(
    (format) => api.download(`/catalog/template/${format}`, undefined, `catalogue-${(school?.code ?? 'school').toLowerCase()}.${format}`),
    { success: (name) => `Downloaded ${name}. Fill it in, then upload it here.` },
  );

  /** Read the chosen file (Excel or CSV) and ask the server what it would change. */
  const inspect = async (file) => {
    if (!file) return;
    setError(null);
    if (file.size > MAX_BYTES) {
      setError(`“${file.name}” is larger than 4 MB, which a catalogue template is not. Check that you chose the filled-in file.`);
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      // An .xlsx is a zip; a .csv is text. What the file is decides how it is sent: a CSV saved
      // from Excel is still a CSV.
      const zipped = /\.(xlsx|xlsm)$/i.test(file.name) && !/^#\s*Sheet\s*:/im.test(text);
      const body = { ...(zipped ? { content: await readBase64(file) } : { csv: text }), dryRun: true };
      if (platform && target) body.schoolId = target;
      setRequest(body);
      setReport(await api.post('/catalog/template/import', body));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setReading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const apply = useAction(() => api.post('/catalog/template/import', { ...request, dryRun: false }), {
    invalidate: [['catalog'], ['dashboard'], ['classes']],
    silent: true,
    onSuccess: (out) => setReport({ ...out, applied: true }),
    onError: (err) => { setError(errorMessage(err)); return true; },
  });

  const rows = report?.rows ?? [];
  const problems = report?.problems ?? [];

  return (
    <Card className="mb-5">
      <CardHeader
        title="Fill in the catalogue as a spreadsheet"
        description="Download the template, complete it in Excel (or a CSV), and upload it again. Nothing is saved until you have seen what it will change."
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" loading={download.isPending} onClick={() => download.mutate('xlsx')}>Download Excel template</Button>
        <Button variant="secondary" onClick={() => download.mutate('csv')} disabled={download.isPending}>Download CSV</Button>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xlsm,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          aria-label="Upload the filled-in template"
          onChange={(e) => inspect(e.target.files?.[0])}
        />
        <Button variant="secondary" loading={reading} onClick={() => inputRef.current?.click()}>Upload the filled-in file…</Button>
        {platform && schools.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-soft">
            <span>Into</span>
            <Select value={target} onChange={(e) => setTarget(e.target.value)} className="w-auto">
              {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </label>
        )}
      </div>
      <p className="mt-3 text-[13px] text-faint">
        Each sheet is one kind of record — campuses, departments, programmes, school years and their semesters, sections, courses
        and grading scales. A row whose code (or name) is already in the catalogue updates it; a new one is added. Rows that begin
        with EXAMPLE- are samples and are ignored.
      </p>

      {error && <Alert tone="bad" className="mt-4" title="The file could not be used">{error}</Alert>}

      {report?.applied ? (
        <Alert tone="ok" className="mt-4" title="The catalogue was saved">
          {plural(report.counts.create, 'record', 'records')} added and {plural(report.counts.update, 'existing record', 'existing records')} updated
          {report.counts.skip > 0 ? `, with ${plural(report.counts.skip, 'row', 'rows')} left out` : ''}. Teachers see the new sections and terms immediately.
          <button type="button" className="ml-1 font-semibold text-brand underline" onClick={() => { setReport(null); setRequest(null); }}>Done</button>
        </Alert>
      ) : report ? (
        <div className="mt-4">
          <Alert tone={report.counts.skip > 0 || problems.length > 0 ? 'warn' : 'info'} title="Nothing has been saved yet">
            This file would add {plural(report.counts.create, 'record', 'records')} and update {plural(report.counts.update, 'record', 'records')}
            {report.counts.skip > 0 ? `, and leave out ${plural(report.counts.skip, 'row', 'rows')}` : ''}. Check the list below, then choose to apply it.
          </Alert>
          {problems.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-soft">
              {problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}
          {rows.length > 0 && (
            <div className="mt-4 max-h-96 overflow-y-auto rounded-xl border border-line">
              <Table>
                <thead><tr><Th>Sheet</Th><Th className="text-right">Line</Th><Th>What</Th><Th>Change</Th><Th>Note</Th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <Tr key={`${r.sheet}-${r.line}-${i}`}>
                      <Td className="text-soft">{r.sheet}</Td>
                      <Td className="text-right tabular-nums text-faint">{r.line}</Td>
                      <Td className="font-medium">{r.name}</Td>
                      <Td><Badge tone={ACTION_TONE[r.action] ?? 'neutral'}>{ACTION_LABEL[r.action] ?? r.action}</Badge></Td>
                      <Td className="text-[13px] text-soft">{r.message ?? ''}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button loading={apply.isPending} onClick={() => apply.mutate()} disabled={report.counts.create + report.counts.update === 0}>
              Save the catalogue
            </Button>
            <Button variant="secondary" disabled={apply.isPending} onClick={() => { setReport(null); setRequest(null); }}>Cancel</Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
