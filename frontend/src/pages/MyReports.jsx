// My problem reports: what I sent, and what came of it.
//
// This is the only thing that comes back to a reporter. There is no reply thread — a report is a
// one-way note — so the status and the single note an administrator can leave are the whole
// conversation. That keeps the promise of "report it and forget it" honest: you can always check.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, LifeBuoy, Trash2, XCircle } from 'lucide-react';
import { useState } from 'react';
import ReportProblem from '../components/ReportProblem.jsx';
import { toast } from '../components/toast.jsx';
import { Badge, Button, Card, ConfirmDialog, EmptyState, PageHeader, Pagination, QueryState } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { formatDateTime, relativeTime } from '../lib/format.js';

const STATUS = {
  OPEN: { label: 'With the administrators', tone: 'warn', icon: Clock },
  RESOLVED: { label: 'Resolved', tone: 'ok', icon: CheckCircle2 },
  DISMISSED: { label: 'Closed', tone: 'neutral', icon: XCircle },
};

const CATEGORY = { BUG: 'Something does not work', CONTENT: 'Wrong or missing content', ACCESS: 'Cannot get in', PERFORMANCE: 'Slow or freezes', OTHER: 'Something else' };

export default function MyReports() {
  const [page, setPage] = useState(1);
  const [reporting, setReporting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(null);
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['reports', 'mine', page], queryFn: () => api.list('/reports', { page, pageSize: 20 }) });

  const withdraw = async () => {
    try {
      await api.delete(`/reports/${withdrawing.id}`);
      toast.success('Your report was withdrawn.');
      client.invalidateQueries({ queryKey: ['reports'] });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setWithdrawing(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="My reports"
        description="Problems you have reported to the administrators and what happened to them."
        actions={<Button icon={LifeBuoy} onClick={() => setReporting(true)}>Report a problem</Button>}
      />
      <QueryState query={{ ...query, data: query.data?.data }}>
        {(list) => (list.length === 0 ? (
          <Card>
            <EmptyState
              icon={LifeBuoy}
              title="You have not reported anything"
              description="If something in the app is broken or shows the wrong thing, tell the administrators. It takes one message."
              action={<Button variant="secondary" icon={LifeBuoy} onClick={() => setReporting(true)}>Report a problem</Button>}
            />
          </Card>
        ) : (
          <ul className="space-y-3">
            {list.map((r) => {
              const s = STATUS[r.status] ?? STATUS.OPEN;
              const Icon = s.icon;
              return (
                <li key={r.id}>
                  <Card>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                          <Icon className="size-4 text-faint" aria-hidden="true" />
                          {CATEGORY[r.category] ?? 'Problem'}
                          <Badge tone={s.tone}>{s.label}</Badge>
                        </p>
                        <p className="mt-1 text-xs text-faint">
                          Sent {relativeTime(r.createdAt)}
                          {r.pageUrl ? <> · from <span className="font-medium text-soft">{r.pageUrl}</span></> : null}
                        </p>
                      </div>
                      {r.status === 'OPEN' && (
                        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setWithdrawing(r)}>Withdraw</Button>
                      )}
                    </div>
                    <p className="mt-3 whitespace-pre-line text-sm text-soft">{r.body}</p>
                    {r.adminNote && (
                      <div className="mt-3 rounded-xl border border-line bg-raised/60 p-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-faint">From the administrators</p>
                        <p className="mt-1 whitespace-pre-line text-sm text-ink">{r.adminNote}</p>
                        {r.handledBy && <p className="mt-1 text-xs text-faint">{r.handledBy} · {formatDateTime(r.handledAt)}</p>}
                      </div>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        ))}
      </QueryState>
      <Pagination meta={query.data?.meta} onPage={setPage} />
      {reporting && <ReportProblem open onClose={() => { setReporting(false); client.invalidateQueries({ queryKey: ['reports'] }); }} />}
      <ConfirmDialog
        open={Boolean(withdrawing)}
        onClose={() => setWithdrawing(null)}
        onConfirm={withdraw}
        title="Withdraw this report?"
        confirmLabel="Withdraw it"
      >
        The administrators will no longer see it. You can report it again if you need to.
      </ConfirmDialog>
    </div>
  );
}
