// Administration → Schools.
//
// One installation can serve more than one institution — Ilocos Sur Polytechnic State College
// beside a DEPED high school, say — and each keeps its own catalogue, people, classes and
// grading scales. A school's own administrator sees the school they work in; a platform
// administrator (an account that belongs to no one school) creates the others and moves between
// them. Every school has its campuses: ISPSC has seven.
import { useQuery } from '@tanstack/react-query';
import { Building2, Landmark, MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { Alert, Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, EmptyState, Field, Input, Modal, ModalActions, PageHeader, QueryState, Select, Table, Td, Textarea, Th, Tr } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { plural } from '../../lib/format.js';
import { useAction } from '../../lib/query.js';

const KINDS = [
  { value: 'COLLEGE', label: 'College or university' },
  { value: 'SENIOR_HIGH', label: 'Senior high school' },
  { value: 'JUNIOR_HIGH', label: 'Junior high school' },
  { value: 'K12', label: 'K-12 school' },
  { value: 'OTHER', label: 'Other' },
];
const kindLabel = (kind) => KINDS.find((k) => k.value === kind)?.label ?? 'Other';

export default function AdminSchools() {
  const { platform, school, chooseSchool, refresh } = useAuth();
  const query = useQuery({ queryKey: ['admin', 'schools'], queryFn: () => api.get('/admin/schools') });
  const overview = useQuery({ queryKey: ['admin', 'school-overview'], queryFn: () => api.get('/admin/school-overview') });
  const [dialog, setDialog] = useState(null);
  const [errors, setErrors] = useState({});

  const save = useAction(
    (body) => (dialog?.row ? api.patch(`/admin/schools/${dialog.row.id}`, body) : api.post('/admin/schools', body)),
    {
      invalidate: [['admin']],
      success: 'The school was saved.',
      onSuccess: async (saved) => {
        setDialog(null);
        await refresh();
        // A new school has nothing in it yet: go straight there to set it up.
        if (platform && !dialog?.row) await chooseSchool(saved.id);
      },
      onError: (err) => {
        if (err.fields) { setErrors(err.fields); return true; }
        setDialog((d) => ({ ...d, error: err.message }));
        return true;
      },
    },
  );
  const remove = useAction((id) => api.delete(`/admin/schools/${id}`), {
    invalidate: [['admin']],
    success: 'The school was deleted.',
    onSuccess: () => setDialog(null),
    onError: () => { setDialog(null); return false; },
  });

  return (
    <>
      <PageHeader
        title="Schools"
        description={platform ? 'The institutions this installation serves. Each keeps its own catalogue, people and classes.' : 'The institution you work in and its campuses.'}
        actions={platform && <Button icon={Plus} onClick={() => { setErrors({}); setDialog({ row: null }); }}>New school</Button>}
      />
      {!platform && <Alert tone="info" className="mb-5">Your account belongs to {school?.name ?? 'one school'}, and you see only its catalogue, people and classes. To serve a second institution, sign in as a platform administrator.</Alert>}

      <QueryState query={query}>
        {(data) => (
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {data.schools.map((s) => (
              <li key={s.id}>
                <Card className="h-full">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><Landmark className="size-4" aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-ink">
                        <span className="break-words">{s.name}</span>
                        {s.id === data.defaultSchoolId && <Badge tone="brand">Main</Badge>}
                        {!s.isActive && <Badge tone="warn">Switched off</Badge>}
                        {s.id === school?.id && <Badge tone="ok">You are here</Badge>}
                      </h2>
                      <p className="text-[13px] text-faint">{s.code} · {kindLabel(s.kind)}{s.shortName ? ` · ${s.shortName}` : ''}</p>
                      <p className="mt-1 text-[13px] text-soft">
                        {plural(s.counts.campuses, 'campus', 'campuses')} · {plural(s.counts.departments, 'department')} · {plural(s.counts.users, 'account')} · {plural(s.counts.classes, 'class', 'classes')}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {platform && s.id !== school?.id && s.isActive && (
                        <Button size="sm" variant="secondary" onClick={async () => { await chooseSchool(s.id); }}>Work here</Button>
                      )}
                      <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${s.name}`} onClick={() => { setErrors({}); setDialog({ row: s }); }} />
                      {platform && s.id !== data.defaultSchoolId && s.counts.users + s.counts.classes + s.counts.departments + s.counts.sections === 0 && (
                        <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Delete ${s.name}`} onClick={() => setDialog({ remove: s })} />
                      )}
                    </div>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </QueryState>

      <Card className="mt-6">
        <CardHeader icon={MapPin} title="Campuses and departments" description="Where the school works from, and which college sits in each place." />
        <QueryState query={overview}>
          {(data) => !data ? <EmptyState icon={Building2} title="No school yet" /> : (
            <>
              <div className="mb-4 flex flex-wrap gap-2">
                {data.campuses.length === 0 && <p className="text-sm text-faint">No campuses yet — add them in the academic catalogue.</p>}
                {data.campuses.map((c) => (
                  <span key={c.id} className="inline-flex items-center gap-2 rounded-xl border border-line px-3 py-1.5 text-sm">
                    <span className="font-semibold text-ink">{c.shortName ?? c.name}</span>
                    <span className="text-faint">{plural(c.departmentCount, 'department')} · {plural(c.sectionCount, 'section')}</span>
                  </span>
                ))}
              </div>
              {data.departments.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <Table>
                    <thead><tr><Th>Department</Th><Th>Campus</Th><Th className="text-right">Programmes</Th><Th className="text-right">Teachers</Th><Th className="text-right">Sections</Th></tr></thead>
                    <tbody>
                      {data.departments.map((d) => (
                        <Tr key={d.id}>
                          <Td><span className="font-semibold">{d.code}</span> — {d.name}</Td>
                          <Td className="text-soft">{d.campus?.name ?? '—'}</Td>
                          <Td className="text-right tabular-nums text-soft">{d.programCount}</Td>
                          <Td className="text-right tabular-nums text-soft">{d.teacherCount}</Td>
                          <Td className="text-right tabular-nums text-soft">{d.sectionCount}</Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              )}
            </>
          )}
        </QueryState>
      </Card>

      {dialog?.row !== undefined && <SchoolDialog row={dialog.row} errors={errors} error={dialog?.error} saving={save.isPending} onSave={(body) => { setErrors({}); save.mutate(body); }} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={Boolean(dialog?.remove)}
        onClose={() => setDialog(null)}
        onConfirm={() => remove.mutate(dialog.remove.id)}
        loading={remove.isPending}
        title={`Delete ${dialog?.remove?.name ?? 'this school'}?`}
        confirmLabel="Delete school"
      >
        Only an empty school can be deleted. One that has people, classes or a catalogue is switched off in its place, so nothing is lost.
      </ConfirmDialog>
    </>
  );
}

function SchoolDialog({ row, errors, error, saving, onSave, onClose }) {
  const [v, setV] = useState({
    name: row?.name ?? '', code: row?.code ?? '', shortName: row?.shortName ?? '',
    kind: row?.kind ?? 'COLLEGE', address: row?.address ?? '', isActive: row?.isActive ?? true,
  });
  const set = (name, value) => setV((s) => ({ ...s, [name]: value }));
  return (
    <Modal open onClose={onClose} title={row ? 'Edit school' : 'New school'} description={row ? undefined : 'A new school starts with one campus of its own; add the rest in the academic catalogue.'}>
      <form onSubmit={(e) => { e.preventDefault(); onSave({ ...v, shortName: v.shortName.trim() || null, address: v.address.trim() || null }); }} className="space-y-4">
        {error && <Alert tone="bad">{error}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="School name" error={errors.name} className="sm:col-span-2"><Input value={v.name} onChange={(e) => set('name', e.target.value)} required maxLength={160} placeholder="e.g. Ilocos Sur Polytechnic State College" data-autofocus /></Field>
          <Field label="Code" error={errors.code} hint="Short and unique, e.g. ISPSC."><Input value={v.code} onChange={(e) => set('code', e.target.value.toUpperCase())} required maxLength={20} placeholder="ISPSC" /></Field>
          <Field label="Short name" error={errors.shortName} optional><Input value={v.shortName} onChange={(e) => set('shortName', e.target.value)} maxLength={60} placeholder="e.g. ISPSC" /></Field>
          <Field label="Type" error={errors.kind}><Select value={v.kind} onChange={(e) => set('kind', e.target.value)}>{KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</Select></Field>
          <Field label="Address" error={errors.address} optional className="sm:col-span-2"><Textarea rows={2} value={v.address} onChange={(e) => set('address', e.target.value)} maxLength={300} placeholder="e.g. Brgy. San Nicolas, Candon City, Ilocos Sur" /></Field>
        </div>
        <Checkbox label="Accepting accounts and classes" description="Switching a school off keeps everything but stops new work in it." checked={v.isActive} onChange={(e) => set('isActive', e.target.checked)} />
        <ModalActions><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving}>Save school</Button></ModalActions>
      </form>
    </Modal>
  );
}
