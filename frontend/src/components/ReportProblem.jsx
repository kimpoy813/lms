// "Report a problem": a one-way note to the administrators.
//
// Deliberately not a conversation. A student or teacher who hits a broken screen wants it fixed —
// not to be drawn into a discussion — so this sends and closes. They can see the outcome later on
// /reports, which is the only thing that comes back. The screen they were on is sent along, because
// "the grade table is wrong" is easier to act on when you also know which page produced it.
import { Send } from 'lucide-react';
import { useState } from 'react';
import { useLocation } from 'react-router';
import { toast } from './toast.jsx';
import { Alert, Button, Field, Modal, ModalActions, Select, Textarea } from './ui.jsx';
import { api } from '../lib/api.js';

const CATEGORIES = [
  { value: 'BUG', label: 'Something does not work' },
  { value: 'CONTENT', label: 'Wrong or missing content' },
  { value: 'ACCESS', label: 'I cannot get in' },
  { value: 'PERFORMANCE', label: 'Slow or freezes' },
  { value: 'OTHER', label: 'Something else' },
];

const MIN_LENGTH = 10;

export default function ReportProblem({ open, onClose }) {
  const [category, setCategory] = useState('BUG');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const location = useLocation();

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
      const res = await api.post('/reports', {
        body: trimmed,
        category,
        // Only the path: a query string can carry a name or a token we have no business storing.
        pageUrl: location.pathname,
      });
      setText('');
      onClose?.();
      toast.success(res.message ?? 'Thank you — the administrators have your report.');
    } catch (err) {
      setError(err.message ?? 'The report could not be sent. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Report a problem"
      description="Tell the administrators about something broken or wrong in the app. This is a one-way report: they will look into it, and you can check the outcome on your reports page."
      size="md"
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="bad">{error}</Alert>}
        <Field label="What kind of problem is it?">
          <Select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Kind of problem">
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
        <Field
          label="What happened?"
          hint="What you did, and what you expected instead. If it is about a class, grade or file, say which."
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
        <p className="text-xs text-faint">
          The page you are on (<span className="font-medium text-soft">{location.pathname}</span>) is sent with it so
          the administrator can find the screen you mean. Please do not include your password.
        </p>
        <ModalActions>
          <Button type="button" variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="submit" icon={Send} loading={busy} disabled={!ready}>
            {trimmed.length > 0 && trimmed.length < MIN_LENGTH ? 'Please add a little more detail' : 'Send the report'}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
