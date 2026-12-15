// "My classes": what a student is enrolled in, what a teacher teaches, or everything (admin).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, BookOpen, CalendarDays, Check, Clock, Copy, KeyRound, MapPin, Plus, Users, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthContext.jsx';
import { Alert, Avatar, Badge, Button, Card, Checkbox, cn, EmptyState, Field, Input, Modal, PageHeader, QueryState, SearchInput, Segmented, Select, Skeleton, Switch, Textarea, useDebounced, useForm } from '../../components/ui.jsx';
import { SortableCardList, SortHint } from '../../components/SortableGrid.jsx';
import { api } from '../../lib/api.js';
import { formatClock, plural, relativeTime } from '../../lib/format.js';
import { useAction } from '../../lib/query.js';
import { applyClassOrder, moveItem, readLegacyClassOrder, savedClassOrder, useClassOrder } from './classOrder.js';
import { CLASS_COLORS, classColor } from './classColors.js';
import { classLabel, DAYS, DAYS_SHORT } from './useClass.js';
import CoursePicker from './CoursePicker.jsx';

export const scheduleSummary = (schedules = []) => {
  if (schedules.length === 0) return 'No fixed schedule';
  const groups = new Map();
  for (const s of schedules) {
    const key = `${s.startTime}-${s.endTime}`;
    groups.set(key, [...(groups.get(key) ?? []), s.dayOfWeek]);
  }
  return [...groups].map(([key, days]) => `${days.sort((a, b) => a - b).map((d) => DAYS_SHORT[d]).join(', ')} ${formatClock(key.split('-')[0])}–${formatClock(key.split('-')[1])}`).join(' · ');
};

export default function Classes() {
  const { user, isStudent, isTeacher, isAdmin, can, setSession, refresh } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('ACTIVE');
  const [search, setSearch] = useState('');
  const [joining, setJoining] = useState(false);
  const [creating, setCreating] = useState(false);
  const [copying, setCopying] = useState(null);
  const term = useDebounced(search.trim());
  // A teacher's classes are filtered by campus and department. They open on their own campus, and
  // "All campuses" is one choice away; an administrator starts with everything in the school.
  const ownCampusId = user?.teacherProfile?.campusId ?? '';
  // Undefined until the teacher chooses: their own campus is the default, not a filter they set.
  const [campusChoice, setCampusChoice] = useState(undefined);
  const campusId = campusChoice === undefined ? (isTeacher ? ownCampusId : '') : campusChoice;
  const [departmentId, setDepartmentId] = useState('');
  const campuses = useQuery({ queryKey: ['catalog', 'campuses'], queryFn: () => api.get('/catalog/campuses', { active: true }), enabled: !isStudent, staleTime: 60_000 });
  const departments = useQuery({ queryKey: ['catalog', 'departments'], queryFn: () => api.get('/catalog/departments', { active: true }), enabled: !isStudent, staleTime: 60_000 });
  const campusList = (campuses.data ?? []).filter((c) => c.isActive !== false);
  // The college list follows the campus: a department names the campus it sits in.
  const departmentList = (departments.data ?? []).filter((d) => d.isActive !== false && (!campusId || !d.campusId || d.campusId === campusId));

  const classes = useQuery({
    queryKey: ['classes', { status, term, campusId, departmentId }],
    queryFn: () => api.get('/classes', { status, search: term || undefined, campusId: campusId || undefined, departmentId: departmentId || undefined }),
  });
  // A teacher may drag their own class cards into the order they like — private to them, and kept
  // with their account so the phone shows the order arranged on the laptop (see classOrder.js).
  // Students and administrators keep the order the server gives.
  // A campus or department narrowing the list beyond its default: arranging is for the whole list.
  const filtered = Boolean(departmentId) || (campusChoice !== undefined && campusChoice !== ownCampusId);
  const canArrange = !isStudent && !isAdmin && status === 'ACTIVE' && !term && !filtered;
  const showOrder = !isStudent && !isAdmin && status === 'ACTIVE' && !term && !departmentId;
  const onOrderSaved = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['classes'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  }, [queryClient]);
  const [order, saveOrder] = useClassOrder(user, setSession, { onSaved: onOrderSaved });
  const refreshedOnMount = useRef(false);
  useEffect(() => {
    // Pull the latest saved class order when a teacher visits Classes (legacy migration already
    // fetches /auth/session itself before writing).
    if (refreshedOnMount.current || !isTeacher) return;
    refreshedOnMount.current = true;
    const hasLegacy = savedClassOrder(user).length === 0 && readLegacyClassOrder(user?.id).length > 0;
    if (!hasLegacy) refresh?.({ maxAgeMs: 5_000 });
  }, [isTeacher, refresh, user]);
  const onMove = (from, to) => {
    // The ids as the list is *displayed*, so the saved arrangement matches what is on screen.
    const rendered = showOrder ? applyClassOrder(classes.data ?? [], order) : (classes.data ?? []);
    saveOrder(moveItem(rendered.map((c) => c.id), from, to));
  };
  const mine = useQuery({ queryKey: ['enrollments', 'mine'], queryFn: () => api.get('/enrollments/mine'), enabled: isStudent });

  const pending = (mine.data?.enrollments ?? []).filter((e) => e.status === 'PENDING' || e.status === 'REJECTED');
  const invitations = mine.data?.invitations ?? [];
  const canCreate = !isStudent && can('class.create');


  return (
    <>
      <PageHeader
        title={isStudent ? 'My classes' : isAdmin ? 'Classes' : 'My classes'}
        description={isStudent ? 'Open a class to see its lessons, assignments and grades.' : isAdmin ? 'Every class in the institution.' : 'Classes you teach.'}
        actions={<>
          {isStudent && <Button icon={KeyRound} onClick={() => setJoining(true)}>Join with a class code</Button>}
          {canCreate && <Button icon={Plus} onClick={() => setCreating(true)}>New class</Button>}
        </>}
      />

      {isStudent && invitations.length > 0 && <Invitations items={invitations} />}
      {isStudent && pending.length > 0 && (
        <Card className="mb-5">
          <h2 className="mb-3 text-sm font-semibold">Join requests</h2>
          <ul className="divide-y divide-line">
            {pending.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{e.class.title}</span>
                  <span className="block text-xs text-faint">{e.class.teacherName} · requested {relativeTime(e.requestedAt)}{e.note ? ` · “${e.note}”` : ''}</span>
                </span>
                {e.status === 'PENDING' ? <Badge tone="warn" icon={Clock}>Waiting for approval</Badge> : <Badge tone="bad" icon={X}>Not approved</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Search classes…" className="w-full sm:w-72" />
        <Segmented label="Show" value={status} onChange={setStatus} options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'ARCHIVED', label: 'Archived' }]} />
        {!isStudent && campusList.length > 0 && (
          <Select
            value={campusId}
            onChange={(e) => {
              setCampusChoice(e.target.value);
              // A department of another campus is not left chosen.
              const chosen = (departments.data ?? []).find((d) => d.id === departmentId);
              if (chosen?.campusId && chosen.campusId !== e.target.value) setDepartmentId('');
            }}
            aria-label="Campus"
            className="w-full sm:w-56"
          >
            <option value="">{isAdmin ? 'All campuses' : 'All my campuses'}</option>
            {campusList.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        )}
        {!isStudent && departmentList.length > 0 && (
          <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} aria-label="Department" className="w-full sm:w-64">
            <option value="">All departments</option>
            {departmentList.map((d) => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}
          </Select>
        )}
      </div>

      <QueryState query={classes} loader={<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-52 rounded-2xl" />)}</div>}>
        {(list) => list.length === 0 ? (
          <Card>
            <EmptyState
              icon={status === 'ARCHIVED' ? Archive : BookOpen}
              title={term ? `No classes match “${term}”` : filtered ? 'No classes match these filters' : status === 'ARCHIVED' ? 'No archived classes' : isStudent ? 'You are not in a class yet' : 'No classes yet'}
              description={term ? null : filtered ? 'Try another campus or department, or show all campuses.' : status === 'ARCHIVED' ? null : isStudent ? 'Ask your teacher for the class code, then join.' : canCreate ? 'Create your first class to add lessons, take attendance and record grades.' : 'Classes are created by the administrator.'}
              action={term || filtered ? (filtered && !term ? <Button variant="secondary" onClick={() => { setCampusChoice(''); setDepartmentId(''); }}>Show all campuses</Button> : null) : status === 'ARCHIVED' ? null : isStudent ? <Button icon={KeyRound} onClick={() => setJoining(true)}>Join with a class code</Button> : canCreate ? <Button icon={Plus} onClick={() => setCreating(true)}>New class</Button> : null}
            />
          </Card>
        ) : (
          <ClassGrid
            classes={applyClassOrder(list, showOrder ? order : [])}
            canArrange={canArrange}
            onMove={onMove}
            render={(c, opts) => <ClassCard cls={c} showTeacher={c.teacher.id !== user.id} onCopy={canCreate ? () => setCopying(c) : null} {...opts} />}
          />
        )}
      </QueryState>

      {joining && <JoinDialog onClose={() => setJoining(false)} />}
      {creating && <CreateClassDialog onClose={() => setCreating(false)} />}
      {copying && <CopyClassDialog cls={copying} onClose={() => setCopying(null)} />}
    </>
  );
}

/**
 * The teacher's own class cards, arranged by dragging one onto another (see SortableGrid).
 *
 * The whole card is the handle: pick it up anywhere and drop it where it belongs. Two nested grids
 * are what makes phones behave: below `sm` the cards are one per row and the list is its own narrow
 * scroller, so a vertical swipe scrolls the list while a horizontal one picks a card up. From `sm`
 * up the cards sit side by side and there is nothing to scroll out of the way.
 */
function ClassGrid({ classes, canArrange, onMove, render }) {
  const grid = 'grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3';
  if (!canArrange) {
    return <ul className={grid}>{classes.map((c) => <li key={c.id} className="min-w-0">{render(c)}</li>)}</ul>;
  }
  return (
    <div>
      <div className="mb-3 flex justify-end"><SortHint /></div>
      <div className="overflow-x-auto pb-1 sm:overflow-visible">
        <SortableCardList
          items={classes.map((c) => ({ id: c.id, label: classLabel(c), data: c }))}
          onMove={onMove}
          render={render}
          label="My classes, in an order you can change"
          className={cn(grid, 'min-w-full sm:min-w-0')}
        />
      </div>
    </div>
  );
}

/**
 * `overlay` is set on the copy that follows the pointer while the card is being carried: it is a
 * picture of the card, so it has no link to follow (a link cannot hold the card's own link) and
 * lets press and focus pass through to the card beneath it.
 */
function ClassCard({ cls, showTeacher, onCopy, overlay = false }) {
  const color = classColor(cls.color);
  const Tag = overlay ? 'div' : Link;
  const tagProps = overlay ? { 'aria-hidden': 'true' } : { to: `/classes/${cls.id}` };
  return (
    <div className="relative h-full">
      <Tag {...tagProps} className={cn('group flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition-shadow', !overlay && 'hover:shadow-pop')}>
        <div className={cn('relative h-24 bg-gradient-to-br p-4 text-white', color.banner)}>
          <p className="pr-10 text-lg font-bold leading-tight tracking-tight">{classLabel(cls)}</p>
          <p className="mt-0.5 line-clamp-2 text-[13px] text-white/85">{cls.course.title}</p>
          {/* Where the class meets and who offers it, when the list is looked at across campuses. */}
          {(cls.campus || cls.department) && (
            <p className="mt-0.5 truncate text-[11px] text-white/75">
              {[cls.campus?.shortName || cls.campus?.name, cls.department?.code].filter(Boolean).join(' · ')}
            </p>
          )}
          {cls.status === 'ARCHIVED' && <span className="absolute right-3 top-3 rounded-full bg-black/30 px-2 py-0.5 text-[11px] font-semibold">Archived</span>}
        </div>
        <div className="flex flex-1 flex-col gap-2.5 p-4 text-[13px] text-soft">
          {showTeacher && (
            <p className="flex items-center gap-2"><Avatar name={cls.teacher.name} fileId={cls.teacher.avatarFileId} size={22} /><span className="truncate font-medium text-ink">{cls.teacher.name}</span></p>
          )}
          <p className="flex items-start gap-2"><CalendarDays className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden="true" /><span>{scheduleSummary(cls.schedules)}</span></p>
          {cls.room && <p className="flex items-center gap-2"><MapPin className="size-4 shrink-0 text-faint" aria-hidden="true" />{cls.room}</p>}
          <p className="mt-auto flex items-center justify-between border-t border-line pt-3 text-xs text-faint">
            <span className="flex items-center gap-1.5"><Users className="size-3.5" aria-hidden="true" />{plural(cls.studentCount, 'student')}</span>
            <span>{cls.semester.name} · {cls.semester.academicYear.name}</span>
          </p>
        </div>
      </Tag>
      {onCopy && !overlay && (
        <button
          type="button"
          onClick={onCopy}
          title="Roll over / copy class to another semester or section"
          aria-label={`Copy ${classLabel(cls)} to another semester or section`}
          className={cn('absolute top-3 z-10 grid size-8 place-items-center rounded-lg bg-black/25 text-white/90 backdrop-blur-sm transition-colors hover:bg-black/45 hover:text-white', cls.status === 'ARCHIVED' ? 'right-20' : 'right-3')}
        >
          <Copy className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function Invitations({ items }) {
  const answer = useAction(({ id, accept }) => api.post(`/enrollments/invitations/${id}/${accept ? 'accept' : 'decline'}`), {
    invalidate: [['enrollments'], ['classes'], ['dashboard']],
    success: (_, { accept }) => (accept ? 'You joined the class.' : 'Invitation declined.'),
  });
  return (
    <Card className="mb-5 border-brand/30">
      <h2 className="mb-3 text-sm font-semibold">Class invitations</h2>
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-brand-soft p-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-ink">{i.class.title}</span>
              <span className="block text-xs text-soft">{i.class.teacherName} invited you · {i.class.semester.name}</span>
            </span>
            <Button size="sm" icon={Check} loading={answer.isPending && answer.variables?.id === i.id && answer.variables.accept} onClick={() => answer.mutate({ id: i.id, accept: true })}>Accept</Button>
            <Button size="sm" variant="secondary" onClick={() => answer.mutate({ id: i.id, accept: false })}>Decline</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function JoinDialog({ onClose }) {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const join = useAction((value) => api.post('/enrollments/join', { code: value }), {
    invalidate: [['classes'], ['enrollments'], ['dashboard']],
    success: (r) => r.message,
    onSuccess: (r) => {
      onClose();
      if (r.status === 'ENROLLED') navigate(`/classes/${r.class.id}`);
    },
    onError: (err) => {
      setError(err.fields?.code ?? err.message);
      return true;
    },
  });
  return (
    <Modal open onClose={onClose} title="Join a class" description="Enter the code your teacher shared with the class." size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button form="join-form" type="submit" loading={join.isPending} disabled={code.trim().length < 4}>Join</Button></>}>
      <form id="join-form" onSubmit={(e) => { e.preventDefault(); setError(null); join.mutate(code.trim()); }}>
        <Field label="Class code" error={error}>
          <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. GB6CCZ7" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={12} className="h-12 text-center font-mono text-lg tracking-[0.3em]" />
        </Field>
      </form>
    </Modal>
  );
}

function CreateClassDialog({ onClose }) {
  const navigate = useNavigate();
  const { user, isAdmin, can } = useAuth();
  const coursePickerId = useId();
  const semesters = useQuery({ queryKey: ['catalog', 'semesters'], queryFn: () => api.get('/catalog/semesters') });
  const courses = useQuery({ queryKey: ['catalog', 'courses'], queryFn: () => api.get('/catalog/courses', { active: true, pageSize: 500 }) });
  const sections = useQuery({ queryKey: ['catalog', 'sections'], queryFn: () => api.get('/catalog/sections') });
  // ISPSC has seven campuses, each with its own colleges: a teacher picks the campus first, and the
  // section list is then the sections that meet there.
  const campuses = useQuery({ queryKey: ['catalog', 'campuses'], queryFn: () => api.get('/catalog/campuses') });
  const teachers = useQuery({ queryKey: ['admin', 'users', 'teachers'], queryFn: () => api.get('/admin/users', { role: 'TEACHER', status: 'ACTIVE', pageSize: 100 }), enabled: isAdmin });
  const mayAddCatalog = can('catalog.create');
  // A teacher's own campus is where their class meets unless they say otherwise.
  const form = useForm({ courseId: '', newCode: '', newTitle: '', newUnits: '3', campusId: isAdmin ? '' : user?.teacherProfile?.campusId ?? '', sectionId: '', newSectionName: '', semesterId: '', teacherId: '', room: '', color: 'indigo', description: '', enrollmentRequiresApproval: false });
  const [schedules, setSchedules] = useState([]);
  const [error, setError] = useState(null);

  const create = useAction((body) => api.post('/classes', body), {
    invalidate: [['classes'], ['dashboard'], ['catalog']],
    success: 'Class created.',
    onSuccess: (cls) => {
      onClose();
      navigate(`/classes/${cls.id}`);
    },
    onError: (err) => {
      if (!form.fail(err)) setError(err.message);
      else setError('Please check the highlighted fields.');
      return true;
    },
  });

  const v = form.values;
  const selectedTeacher = isAdmin ? (teachers.data?.find((t) => t.id === v.teacherId) ?? null) : user;
  const departmentId = isAdmin ? selectedTeacher?.teacherProfile?.departmentId : user.teacherProfile?.departmentId;
  const semesterId = v.semesterId || semesters.data?.find((s) => s.isCurrent)?.id || semesters.data?.[0]?.id || '';
  const campusList = (campuses.data ?? []).filter((c) => c.isActive !== false);
  // In a single-campus school the hidden campus field still resolves to that one campus.
  const selectedCampusId = v.campusId || (campusList.length === 1 ? campusList[0].id : '');
  // Catalogue courses belong to a campus. Narrow by the selected campus, while still allowing
  // teachers to choose any department's offerings there (their own is grouped first).
  const visibleCourses = (courses.data ?? []).filter((c) => c.isActive && (!selectedCampusId || c.campusId === selectedCampusId));
  const courseGroups = [...visibleCourses.reduce((groups, c) => {
    const key = c.departmentId ?? c.department?.id ?? '';
    if (!groups.has(key)) groups.set(key, { id: key, name: c.department?.name ?? 'No department', courses: [] });
    groups.get(key).courses.push(c);
    return groups;
  }, new Map()).values()].sort((a, b) => (a.id === departmentId ? -1 : b.id === departmentId ? 1 : a.name.localeCompare(b.name)));
  // Sections without their own campus remain available across campuses for older catalogues.
  const sectionList = (sections.data ?? []).filter((s) => s.isActive && (!selectedCampusId || !s.campusId || s.campusId === selectedCampusId));
  // A choice of campus narrows both lists and clears existing choices that belong elsewhere.
  const chooseCampus = (campusId) => {
    form.set('campusId', campusId);
    const chosenCourse = (courses.data ?? []).find((c) => c.id === v.courseId);
    if (v.courseId && v.courseId !== 'new' && campusId && chosenCourse?.campusId !== campusId) form.set('courseId', '');
    const chosenSection = (sections.data ?? []).find((s) => s.id === v.sectionId);
    if (chosenSection?.campusId && campusId && chosenSection.campusId !== campusId) form.set('sectionId', '');
  };
  const ready = semesterId && (v.courseId === 'new' ? v.newCode.trim() && v.newTitle.trim() : v.courseId) && (!isAdmin || v.teacherId);
  const submit = (e) => {
    e.preventDefault();
    if (!ready) {
      if (!v.courseId) form.setErrors((errors) => ({ ...errors, courseId: 'Choose a course.' }));
      return;
    }
    setError(null);
    create.mutate({
      semesterId,
      ...(v.courseId === 'new' ? { newCourse: { code: v.newCode.trim(), title: v.newTitle.trim(), units: v.newUnits === '' ? 3 : Number(v.newUnits) } } : { courseId: v.courseId }),
      ...(selectedCampusId ? { campusId: selectedCampusId } : {}),
      ...(v.sectionId === 'new' ? { newSectionName: v.newSectionName.trim() } : v.sectionId ? { sectionId: v.sectionId } : {}),
      ...(isAdmin && v.teacherId ? { teacherId: v.teacherId } : {}),
      room: v.room.trim() || null,
      description: v.description.trim() || null,
      color: v.color,
      enrollmentRequiresApproval: v.enrollmentRequiresApproval,
      schedules: schedules.map((s) => ({ ...s, room: v.room.trim() || null })),
    });
  };

  return (
    <Modal open onClose={onClose} title="New class" description="A class is one course taught to one section in one semester." size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button form="class-form" type="submit" loading={create.isPending} disabled={!ready}>Create class</Button></>}>
      {semesters.isSuccess && semesters.data.length === 0 ? (
        <Alert tone="warn" title="No semester has been set up yet">{isAdmin ? <>Add an academic year and semester in the <Link to="/admin/catalog" className="font-semibold text-brand underline">academic catalogue</Link> first.</> : 'Ask the administrator to add the current semester first.'}</Alert>
      ) : (
        <form id="class-form" onSubmit={submit} className="space-y-4">
          {error && <Alert tone="bad">{error}</Alert>}
          {campusList.length > 1 && (
            <Field label="Campus" optional hint="Select a campus to narrow the course and section lists, or leave All campuses to browse the school.">
              <Select value={v.campusId} onChange={(e) => chooseCampus(e.target.value)} aria-label="Campus">
                <option value="">All campuses</option>
                {campusList.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field controlId={coursePickerId} label="Course" required error={form.errors.courseId} hint="The campus above filters this searchable list; courses are grouped by department.">
              <CoursePicker id={coursePickerId} value={v.courseId} groups={courseGroups} onChange={(value) => form.set('courseId', value)} allowNew={mayAddCatalog} error={form.errors.courseId} />
            </Field>
            <Field label="Semester" required error={form.errors.semesterId}>
              <Select value={semesterId} onChange={(e) => form.set('semesterId', e.target.value)} required>
                {(semesters.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.label}{s.isCurrent ? ' (current)' : ''}</option>)}
              </Select>
            </Field>
          </div>
          {v.courseId === 'new' && (
            <div className="grid gap-4 rounded-xl bg-raised p-4 sm:grid-cols-[8rem_1fr_6rem]">
              <Field label="Code" required error={form.errors['newCourse.code']}><Input {...form.bind('newCode')} placeholder="IT 102" /></Field>
              <Field label="Course title" required error={form.errors['newCourse.title']}><Input {...form.bind('newTitle')} placeholder="Computer Programming 1" /></Field>
              <Field label="Units" error={form.errors['newCourse.units']}><Input type="number" min="0" max="12" step="any" inputMode="decimal" placeholder="e.g. 4.25" {...form.bind('newUnits')} /></Field>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Section" optional error={form.errors.sectionId}>
              <Select {...form.bind('sectionId')} aria-label="Section">
                <option value="">No section</option>
                {sectionList.map((s) => <option key={s.id} value={s.id}>{s.name}{s.campus?.name ? ` — ${s.campus.name}` : ''}</option>)}
                {mayAddCatalog && <option value="new">＋ Add a new section…</option>}
              </Select>
            </Field>
            {v.sectionId === 'new'
              ? <Field label="New section name" required error={form.errors.newSectionName}><Input {...form.bind('newSectionName')} placeholder="BSIT 1B" /></Field>
              : <Field label="Room" optional><Input {...form.bind('room')} placeholder="Room 204" /></Field>}
          </div>
          {v.sectionId === 'new' && <Field label="Room" optional><Input {...form.bind('room')} placeholder="Room 204" /></Field>}
          {isAdmin && (
            <Field label="Teacher" required error={form.errors.teacherId}>
              <Select value={v.teacherId} onChange={(e) => { form.set('teacherId', e.target.value); form.set('courseId', ''); }} required>
                <option value="">Choose a teacher…</option>
                {(teachers.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}{t.teacherProfile?.department?.name ? ` · ${t.teacherProfile.department.name}` : ''}</option>)}
              </Select>
            </Field>
          )}
          <ScheduleEditor value={schedules} onChange={setSchedules} />
          <Field label="Description" optional><Textarea rows={2} {...form.bind('description')} maxLength={2000} /></Field>
          <Field label="Colour">
            <ColorPicker value={v.color} onChange={(c) => form.set('color', c)} />
          </Field>
          <Switch checked={v.enrollmentRequiresApproval} onChange={(on) => form.set('enrollmentRequiresApproval', on)} label="Approve students before they join" description="Students who enter the class code wait for your approval." />
        </form>
      )}
    </Modal>
  );
}

export function ColorPicker({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Class colour" className="flex flex-wrap gap-2">
      {CLASS_COLORS.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} title={c} onClick={() => onChange(c)} className={cn('grid size-8 place-items-center rounded-full text-white', classColor(c).bar, value === c && 'ring-2 ring-brand ring-offset-2 ring-offset-surface')}>
          {value === c && <Check className="size-4" aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

/** Weekly meeting times. */
export function ScheduleEditor({ value, onChange }) {
  const update = (i, patch) => onChange(value.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-ink">Weekly schedule <span className="text-xs font-normal text-faint">optional</span></legend>
      {value.length > 0 && (
        <ul className="mb-2 space-y-2">
          {value.map((s, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <Select value={s.dayOfWeek} onChange={(e) => update(i, { dayOfWeek: Number(e.target.value) })} aria-label="Day" className="w-full sm:w-36">
                {DAYS.map((d, n) => <option key={d} value={n}>{d}</option>)}
              </Select>
              <Input type="time" value={s.startTime} onChange={(e) => update(i, { startTime: e.target.value })} aria-label="Starts" className="min-w-[7rem] flex-1 sm:w-32 sm:flex-none" />
              <span className="text-faint">to</span>
              <Input type="time" value={s.endTime} onChange={(e) => update(i, { endTime: e.target.value })} aria-label="Ends" className="min-w-[7rem] flex-1 sm:w-32 sm:flex-none" />
              <Button variant="ghost" size="sm" icon={X} onClick={() => onChange(value.filter((_, n) => n !== i))} aria-label="Remove this meeting" />
            </li>
          ))}
        </ul>
      )}
      <Button variant="secondary" size="sm" icon={Plus} onClick={() => onChange([...value, { dayOfWeek: value.at(-1) ? Math.min(6, value.at(-1).dayOfWeek + 2) : 1, startTime: value.at(-1)?.startTime ?? '09:00', endTime: value.at(-1)?.endTime ?? '10:00' }])}>Add a meeting</Button>
    </fieldset>
  );
}

export function CopyClassDialog({ cls, onClose }) {
  const navigate = useNavigate();
  const { isAdmin, can } = useAuth();
  const semesters = useQuery({ queryKey: ['catalog', 'semesters'], queryFn: () => api.get('/catalog/semesters') });
  const sections = useQuery({ queryKey: ['catalog', 'sections'], queryFn: () => api.get('/catalog/sections') });
  const teachers = useQuery({ queryKey: ['admin', 'users', 'teachers'], queryFn: () => api.get('/admin/users', { role: 'TEACHER', status: 'ACTIVE', pageSize: 100 }), enabled: isAdmin });
  const mayAddCatalog = can('catalog.create');
  const [v, setV] = useState({
    semesterId: '',
    sectionId: cls.section?.id ?? '',
    newSectionName: '',
    room: cls.room ?? '',
    color: cls.color ?? 'indigo',
    teacherId: cls.teacher?.id ?? '',
    includeSyllabus: true,
    includeGradeSetup: true,
    includeModules: true,
    includeAssignments: true,
    includeQuizzes: true,
  });
  const [error, setError] = useState(null);

  const defaultSemester =
    semesters.data?.find((s) => s.isCurrent && s.id !== cls.semester?.id)?.id ||
    semesters.data?.find((s) => s.id !== cls.semester?.id)?.id ||
    semesters.data?.[0]?.id ||
    '';
  const semesterId = v.semesterId || defaultSemester;

  const copy = useAction(
    () =>
      api.post(`/classes/${cls.id}/copy`, {
        semesterId,
        ...(v.sectionId === 'new'
          ? { newSectionName: v.newSectionName.trim(), sectionId: null }
          : { sectionId: v.sectionId || null }),
        room: v.room.trim() || null,
        color: v.color,
        ...(isAdmin && v.teacherId ? { teacherId: v.teacherId } : {}),
        includeSyllabus: v.includeSyllabus,
        includeGradeSetup: v.includeGradeSetup,
        includeModules: v.includeModules,
        includeAssignments: v.includeAssignments,
        includeQuizzes: v.includeQuizzes,
      }),
    {
      invalidate: [['classes'], ['dashboard']],
      success: (created) => {
        const s = created.summary;
        return s
          ? `Class copied (${plural(s.modules, 'module')}, ${plural(s.assignments, 'assignment')}, ${plural(s.quizzes, 'quiz')} imported as drafts).`
          : 'Class copied to the new semester.';
      },
      onSuccess: (created) => {
        onClose();
        navigate(`/classes/${created.id}`);
      },
      onError: (err) => {
        setError(err.fields ? Object.values(err.fields).join(' ') : err.message);
        return true;
      },
    },
  );

  const ready = Boolean(semesterId) && (v.sectionId !== 'new' || Boolean(v.newSectionName.trim()));

  return (
    <Modal
      open
      onClose={onClose}
      title={`Roll over ${classLabel(cls)}`}
      description="Copies course structure and materials into a fresh class. Enrolments, attendance, and grades stay with the original class."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button icon={Copy} loading={copy.isPending} disabled={!ready} onClick={() => { setError(null); copy.mutate(); }}>Create class copy</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="bad">{error}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Target semester">
            <Select value={semesterId} onChange={(e) => setV((s) => ({ ...s, semesterId: e.target.value }))}>
              {(semesters.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.label}{s.isCurrent ? ' (current)' : ''}{s.id === cls.semester?.id ? ' — same term' : ''}</option>
              ))}
            </Select>
          </Field>
          <Field label="Section">
            <Select value={v.sectionId} onChange={(e) => setV((s) => ({ ...s, sectionId: e.target.value }))}>
              <option value="">No section</option>
              {(sections.data ?? []).filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              {mayAddCatalog && <option value="new">＋ Add a new section…</option>}
            </Select>
          </Field>
        </div>
        {v.sectionId === 'new' && (
          <Field label="New section name">
            <Input value={v.newSectionName} onChange={(e) => setV((s) => ({ ...s, newSectionName: e.target.value }))} placeholder="e.g. BSIT 2A" />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Room" optional>
            <Input value={v.room} onChange={(e) => setV((s) => ({ ...s, room: e.target.value }))} placeholder="Room 204" />
          </Field>
          {isAdmin && (
            <Field label="Teacher">
              <Select value={v.teacherId} onChange={(e) => setV((s) => ({ ...s, teacherId: e.target.value }))}>
                {(teachers.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </Field>
          )}
        </div>
        <Field label="Colour">
          <ColorPicker value={v.color} onChange={(c) => setV((s) => ({ ...s, color: c }))} />
        </Field>
        <fieldset className="space-y-2 rounded-xl border border-line bg-raised/50 p-3.5">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-faint">What to copy</legend>
          <Checkbox label="Syllabus & learning outcomes" checked={v.includeSyllabus} onChange={(e) => setV((s) => ({ ...s, includeSyllabus: e.target.checked }))} />
          <Checkbox label="Grading periods & category weights" checked={v.includeGradeSetup} onChange={(e) => setV((s) => ({ ...s, includeGradeSetup: e.target.checked }))} />
          <Checkbox label="Modules, lessons & attached resources (as drafts)" checked={v.includeModules} onChange={(e) => setV((s) => ({ ...s, includeModules: e.target.checked }))} />
          <Checkbox label="Assignments & rubrics (as drafts without due dates)" checked={v.includeAssignments} onChange={(e) => setV((s) => ({ ...s, includeAssignments: e.target.checked }))} />
          <Checkbox label="Quizzes & examinations (as drafts without schedules)" checked={v.includeQuizzes} onChange={(e) => setV((s) => ({ ...s, includeQuizzes: e.target.checked }))} />
        </fieldset>
      </div>
    </Modal>
  );
}
