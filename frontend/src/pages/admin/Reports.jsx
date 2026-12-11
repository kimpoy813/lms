// Administration → Problem reports: the queue of one-way reports from students and teachers.
//
// A report has no reply thread. Reading one and closing it — with an optional note the reporter
// sees on their own reports page — is the whole workflow. Keeping it to that keeps the queue
// drainable; anything that needs a conversation belongs in Messages.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Inbox, LifeBuoy, XCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from '../../components/toast.jsx';
import { Alert, Badge, Button, Card, EmptyState, Field, Modal, ModalActions, PageHeader, Pagination, QueryState, Segmented, Tabs, Textarea } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { formatDateTime, relativeTime } from '../../lib/format.js';

const CATEGORY = { BUG: 'Does not work', CONTENT: 'Content', ACCESS: 'Cannot get in', PERFORMANCE: 'Slow or freezes', OTHER: 'Other' };
const STATUS = { OPEN: { label: 'Open', tone: 'warn' }, RESOLVED: { label: 'Resolved', tone: 'ok' }, DISMISSED: { label: 'Closed', tone: 'neutral' } };
const ROLE = { STUDENT: 'Student', TEACHER: 'Teacher' };

export default function AdminReports() {
  const [status, setStatus] = useState('OPEN');
  const [page, setPage] = useState(1);
  const [closing, setClosing] = useState(null);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['admin', 'reports', status, page],
    queryFn: () => api.list('/reports/admin', { status: status || undefined, page, pageSize: 20 }),
    placeholderData: (prev) => prev,
  });
  const counts = query.data?.meta?.statusCounts ?? {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  const close = async (body) => {
    try {
      await api.post(`/reports/admin/${closing.id}/resolve`, body);
      toast.success('The report was closed and the reporter was told.');
      client.invalidateQueries({ queryKey: ['admin', 'reports'] });
      setClosing(null);
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Problem reports"
        description="One-way reports from students and teachers about things that are broken or wrong. Read one and close it — the person hears the outcome once."
      />
      <Tabs
        className="mb-4"
        value={status}
        onChange={(next) => { setStatus(next); setPage(1); }}
        tabs={[
          { value: 'OPEN', label: 'Open', count: counts.OPEN },
          { value: 'RESOLVED', label: 'Resolved', count: counts.RESOLVED },
          { value: 'DISMISSED', label: 'Closed', count: counts.DISMISSED },
          { value: '', label: 'All', count: total },
        ]}
      />
      <QueryState query={{ ...query, data: query.data?.data }}>
        {(list) => (list.length === 0 ? (
          <Card>
            <EmptyState
              icon={status === 'OPEN' ? CheckCircle2 : Inbox}
              title={status === 'OPEN' ? 'Nothing waiting' : 'No reports here'}
              description={status === 'OPEN' ? 'Every report has been dealt with.' : 'Reports you have closed appear here.'}
            />
          </Card>
        ) : (
          <ul className="space-y-3">
            {list.map((r) => {
              const s = STATUS[r.status] ?? STATUS.OPEN;
              return (
                <li key={r.id}>
                  <Card>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                          <LifeBuoy className="size-4 text-brand" aria-hidden="true" />
                          {CATEGORY[r.category] ?? 'Problem'}
                          <Badge tone={s.tone}>{s.label}</Badge>
                        </p>
                        <p className="mt-1 text-xs text-faint">
                          {r.reporter?.name ?? 'Former user'}
                          {r.reporter ? <> · {ROLE[r.reporter.role] ?? r.reporter.role}</> : null}
                          {' · '}{relativeTime(r.createdAt)}
                          {r.pageUrl ? <> · on <span className="font-medium text-soft">{r.pageUrl}</span></> : null}
                        </p>
                      </div>
                      {r.status === 'OPEN' && (
                        <Button size="sm" variant="secondary" icon={CheckCircle2} onClick={() => setClosing(r)}>Close report</Button>
                      )}
                    </div>
                    <p className="mt-3 whitespace-pre-line text-sm text-soft">{r.body}</p>
                    {r.adminNote && (
                      <p className="mt-3 rounded-xl border border-line bg-raised/60 p-3 text-sm text-ink">
                        <span className="text-xs font-semibold uppercase tracking-wide text-faint">Note sent to the reporter: </span>
                        {r.adminNote}
                        {r.handledAt && <span className="mt-1 block text-xs text-faint">{r.handledBy} · {formatDateTime(r.handledAt)}</span>}
                      </p>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        ))}
      </QueryState>
      <Pagination meta={query.data?.meta} onPage={setPage} />
      {closing && <CloseReport report={closing} onClose={() => setClosing(null)} onConfirm={close} />}
    </>
  );
}

function CloseReport({ report, onClose, onConfirm }) {
  const [status, setStatus] = useState('RESOLVED');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await onConfirm({ status, ...(note.trim() ? { note: note.trim() } : {}) });
    } finally {
      // onConfirm closes this dialog on success; on failure it reports and we stay open, so the
      // button must become usable again either way.
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Close this report"
      description={report.reporter ? `${report.reporter.name} will be told the outcome, once.` : 'The reporter will be told the outcome, once.'}
      size="md"
    >
      <div className="space-y-4">
        <Segmented
          label="Outcome"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'RESOLVED', label: 'Resolved' },
            { value: 'DISMISSED', label: 'Not a problem' },
          ]}
        />
        <Field
          label="Note for the reporter"
          hint="Optional. This is the only thing they hear back, so say what happened if it helps."
        >
          <Textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} data-autofocus placeholder="Fixed — the grades page was showing a stale cache." />
        </Field>
        {!note.trim() && (
          <Alert tone="info">Without a note they will be told it was {status === 'RESOLVED' ? 'resolved' : 'closed'}.</Alert>
        )}
        <ModalActions>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            icon={status === 'RESOLVED' ? CheckCircle2 : XCircle}
            loading={busy}
            onClick={submit}
          >
            {status === 'RESOLVED' ? 'Mark resolved' : 'Close as not a problem'}
          </Button>
        </ModalActions>
      </div>
    </Modal>
  );
}
