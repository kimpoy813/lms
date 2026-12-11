// "Report a problem": one step from wherever you are to a message the administrators actually read.
//
// The report is a real conversation, not a fire-and-forget form: the person files it once, it opens
// the support thread in Messages, and administrators answer there. The page they were on is sent
// along, because "the grade table is wrong" is much easier to act on when you also know which
// screen produced it — and it is the one piece of context people never think to include.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Send } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { toast } from './toast.jsx';
import { Alert, Button, Field, Modal, ModalActions, Textarea } from './ui.jsx';
import { api } from '../lib/api.js';

const MIN_LENGTH = 10;

export default function ReportProblem({ open, onClose }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const support = useQuery({ queryKey: ['messages', 'support'], queryFn: () => api.get('/messages/support'), enabled: open });

  const trimmed = text.trim();
  const ready = trimmed.length >= MIN_LENGTH && !busy;

  const close = () => {
    if (busy) return;
    setText('');
    setError(null);
    onClose?.();
  };

  const submit = async (e) => {
    e?.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post('/messages/support', {
        body: trimmed,
        // Only the path: a query string can carry a token or a name we have no business storing.
        pageUrl: location.pathname,
      });
      client.invalidateQueries({ queryKey: ['messages'] });
      setText('');
      onClose?.();
      toast.success('Thanks — the administrators have your report. They will answer in Messages.');
      // Take the person to the thread, so it is obvious where the answer will arrive.
      navigate(`/messages?c=${res.conversationId}`);
    } catch (err) {
      setError(err.message ?? 'The report could not be sent. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const noAdmins = support.data && !support.data.available;

  return (
    <Modal
      open={open}
      onClose={close}
      title="Report a problem"
      description="Something broken, missing, or showing the wrong thing? Tell the administrators. This starts a private conversation you can follow up in."
      size="md"
    >
      <form onSubmit={submit} className="space-y-4">
        {noAdmins && (
          <Alert tone="warn" title="No administrator is available right now">
            A report still needs somebody to read it. Please tell your teacher or the school office as well.
          </Alert>
        )}
        {error && <Alert tone="bad">{error}</Alert>}
        <Field
          label="What went wrong?"
          hint="What you did, and what you expected to happen instead. If it is about a specific class, grade or file, say which."
          required
        >
          <Textarea
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={5000}
            placeholder="For example: I opened my grades and Quiz 1 says “missing”, but I submitted it on Monday."
            data-autofocus
          />
        </Field>
        <p className="flex items-start gap-2 text-xs text-faint">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            The page you are on (<span className="font-medium text-soft">{location.pathname}</span>) is sent with the
            report so the administrator can find the screen you mean. Please do not include passwords.
          </span>
        </p>
        <ModalActions>
          <Button type="button" variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="submit" icon={Send} loading={busy} disabled={!ready}>
            {trimmed.length > 0 && trimmed.length < MIN_LENGTH ? `Please add a little more detail` : 'Send the report'}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
