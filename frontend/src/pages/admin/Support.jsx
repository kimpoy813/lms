// Administration → Problem reports: every "report a problem" thread in one list.
//
// An ordinary message from a student is a conversation; a problem report is a queue. Nothing here
// is new data — each row opens the same support conversation the person sees — but putting the
// reports together means a broken screen cannot be missed among a term's worth of messages.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LifeBuoy, MessageSquare } from 'lucide-react';
import { Link } from 'react-router';
import { Avatar, Badge, Card, EmptyState, PageHeader, QueryState, SearchInput, Spinner, Td, Th, Tr, Table, useDebounced } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { relativeTime } from '../../lib/format.js';
import { useLiveInterval } from '../../lib/live.js';
import { useSocketEvent } from '../../lib/socket.js';
import { useCallback, useState } from 'react';

export default function AdminSupport() {
  const [term, setTerm] = useState('');
  const search = useDebounced(term.trim());
  const client = useQueryClient();
  // Reports arrive without a refresh, so the queue stays current while an administrator is watching.
  useSocketEvent('message:new', useCallback(() => client.invalidateQueries({ queryKey: ['admin', 'support'] }), [client]));
  const query = useQuery({
    queryKey: ['admin', 'support'],
    queryFn: () => api.get('/messages/support/inbox'),
    refetchInterval: useLiveInterval(60_000, 120_000),
  });

  const all = query.data ?? [];
  const rows = all.filter((r) => !search || (r.reporter?.name ?? '').toLowerCase().includes(search.toLowerCase()));
  const unreadTotal = all.reduce((sum, r) => sum + (r.unread ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Problem reports"
        description="Reports from students and teachers. Answer one and it continues as a private conversation with that person."
        actions={unreadTotal > 0 ? <Badge tone="warn">{unreadTotal} unread</Badge> : null}
      />
      <div className="mb-4">
        <SearchInput value={term} onChange={setTerm} placeholder="Search by the person who reported it…" className="w-full sm:w-80" />
      </div>
      <QueryState query={{ ...query, data: rows }}>
        {(list) => {
          if (list.length === 0) {
            return (
              <Card>
                <EmptyState
                  icon={LifeBuoy}
                  title={search ? 'No report matches' : 'No problem reports'}
                  description={search ? 'Try another name.' : 'When a student or teacher reports something broken, it appears here.'}
                />
              </Card>
            );
          }
          return (
            <Table>
              <thead>
                <tr><Th>Reported by</Th><Th>Last message</Th><Th className="max-sm:hidden">Sent</Th><Th><span className="sr-only">Open</span></Th></tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <Tr key={r.id}>
                    <Td>
                      <span className="flex items-center gap-2.5">
                        <Avatar name={r.reporter?.name} fileId={r.reporter?.avatarFileId} size={32} />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 font-medium text-ink">
                            {r.reporter?.name ?? 'Former user'}
                            {r.unread > 0 && <Badge tone="warn">{r.unread} new</Badge>}
                          </span>
                          {r.reporter && <span className="block text-xs text-faint">{{ STUDENT: 'Student', TEACHER: 'Teacher' }[r.reporter.role] ?? ''}</span>}
                        </span>
                      </span>
                    </Td>
                    <Td className="max-w-md"><span className="line-clamp-2 text-soft">{r.lastMessage?.preview ?? 'No messages yet'}</span></Td>
                    <Td className="max-sm:hidden whitespace-nowrap text-faint">{relativeTime(r.lastMessageAt)}</Td>
                    <Td className="text-right">
                      <Link to={`/messages?c=${r.id}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline">
                        <MessageSquare className="size-4" aria-hidden="true" /> Open
                      </Link>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          );
        }}
      </QueryState>
      {query.isPending && <div className="grid place-items-center py-10"><Spinner /></div>}
    </>
  );
}
