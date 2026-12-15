import { BookOpen, Check, ChevronDown, Plus, Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../components/ui.jsx';

/** A searchable, campus-scoped course picker with a themed list instead of native option styling. */
export default function CoursePicker({ id, value, groups, onChange, allowNew = false, error }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const searchRef = useRef(null);
  const listId = `${id}-listbox`;

  const allOptions = groups.flatMap((group) => group.courses.map((course) => ({ type: 'course', id: course.id, course })));
  if (allowNew) allOptions.push({ type: 'new', id: 'new' });

  const needle = search.trim().toLocaleLowerCase();
  const filteredGroups = groups
    .map((group) => ({
      ...group,
      courses: group.courses.filter((course) => !needle || `${course.code} ${course.title} ${group.name}`.toLocaleLowerCase().includes(needle)),
    }))
    .filter((group) => group.courses.length > 0);
  const options = filteredGroups.flatMap((group) => group.courses.map((course) => ({ type: 'course', id: course.id, course })));
  if (allowNew) options.push({ type: 'new', id: 'new' });

  const selectedCourse = allOptions.find((option) => option.type === 'course' && option.id === value)?.course;
  const optionIndexes = new Map(options.map((option, index) => [option.type === 'new' ? 'new' : option.id, index]));
  const activeOption = options[activeIndex];
  const activeOptionId = activeOption ? `${id}-option-${activeIndex}` : undefined;

  const openPicker = () => {
    setSearch('');
    const selectedIndex = allOptions.findIndex((option) => option.id === value);
    setActiveIndex(Math.max(0, selectedIndex));
    setPosition(null);
    setOpen(true);
  };

  const closePicker = (refocus = false) => {
    setOpen(false);
    setSearch('');
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  };

  const choose = (option) => {
    onChange(option.id);
    closePicker(true);
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const anchor = triggerRef.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (!anchor || !panel) return;

      const edge = 8;
      const gap = 6;
      const maxPanelHeight = 368;
      const width = Math.min(Math.max(anchor.width, 320), Math.max(180, window.innerWidth - edge * 2));
      const measuredHeight = panel.getBoundingClientRect().height || panel.offsetHeight || maxPanelHeight;
      const height = Math.min(measuredHeight, maxPanelHeight);
      const below = Math.max(0, window.innerHeight - anchor.bottom - edge);
      const above = Math.max(0, anchor.top - edge);
      const openAbove = below < Math.min(height, 280) && above > below;
      const available = openAbove ? above : below;
      const maxHeight = Math.max(150, Math.min(maxPanelHeight, available - gap));
      const placedHeight = Math.min(height, maxHeight);
      const left = Math.max(edge, Math.min(anchor.left, window.innerWidth - width - edge));
      const top = openAbove
        ? Math.max(edge, anchor.top - gap - placedHeight)
        : Math.min(anchor.bottom + gap, window.innerHeight - edge - placedHeight);
      setPosition({ left, top, width, maxHeight });
    };

    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    searchRef.current?.focus({ preventScroll: true });
    const onPointerDown = (event) => {
      if (!triggerRef.current?.contains(event.target) && !panelRef.current?.contains(event.target)) closePicker();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open || !activeOptionId) return;
    document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeOptionId]);

  const moveActive = (step) => {
    if (options.length === 0) return;
    setActiveIndex((index) => (index + step + options.length) % options.length);
  };

  const focusDialogNeighbor = (backwards) => {
    const dialog = triggerRef.current?.closest('[role="dialog"]');
    if (!dialog) return triggerRef.current?.focus({ preventScroll: true });
    const focusable = [...dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter((element) => element.offsetParent !== null);
    const index = focusable.indexOf(triggerRef.current);
    const target = focusable[index + (backwards ? -1 : 1)];
    closePicker();
    (target ?? triggerRef.current)?.focus({ preventScroll: true });
  };

  const onSearchKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActive(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(-1);
    } else if (event.key === 'Home' && options.length > 0) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && options.length > 0) {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    } else if (event.key === 'Enter' && activeOption) {
      event.preventDefault();
      choose(activeOption);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePicker(true);
    } else if (event.key === 'Tab') {
      // The popup is portalled outside the modal's normal tab order. Close it and continue from
      // the trigger so keyboard users stay inside the dialog.
      event.preventDefault();
      event.stopPropagation();
      focusDialogNeighbor(event.shiftKey);
    }
  };

  const fieldDescription = error ? `${id}-error` : `${id}-hint`;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-required="true"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={fieldDescription}
        onClick={() => (open ? closePicker() : openPicker())}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            openPicker();
          }
        }}
        className={cn(
          'flex h-12 w-full items-center justify-between gap-3 rounded-lg border bg-surface px-3 text-left text-sm text-ink transition-colors focus:outline-none focus:ring-2 focus:ring-brand/25',
          error ? 'border-bad focus:border-bad' : 'border-line-strong focus:border-brand',
          open && 'border-brand ring-2 ring-brand/20',
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
            <BookOpen className="size-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            {selectedCourse ? (
              <>
                <span className="block truncate font-semibold text-ink">{selectedCourse.title}</span>
                <span className="block truncate text-xs text-faint">{selectedCourse.code}{selectedCourse.units != null ? ` · ${selectedCourse.units} units` : ''}</span>
              </>
            ) : value === 'new' ? (
              <>
                <span className="block truncate font-semibold text-ink">New course</span>
                <span className="block truncate text-xs text-faint">Enter the course details below</span>
              </>
            ) : (
              <span className="block truncate text-soft">Choose a course…</span>
            )}
          </span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-faint transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>

      {open && createPortal(
        <div
          ref={panelRef}
          style={{
            left: position?.left ?? 0,
            top: position?.top ?? 0,
            width: position?.width ?? 'min(28rem, calc(100vw - 1rem))',
            maxHeight: position?.maxHeight ?? 'min(23rem, calc(100dvh - 1rem))',
            visibility: position ? 'visible' : 'hidden',
          }}
          className="animate-pop fixed z-[70] flex max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-pop"
        >
          <div className="border-b border-line bg-surface px-3 py-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-soft">Choose a course</p>
              <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-faint">
                {groups.reduce((count, group) => count + group.courses.length, 0)} available
              </span>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                role="searchbox"
                value={search}
                onChange={(event) => { setSearch(event.target.value); setActiveIndex(0); }}
                onKeyDown={onSearchKeyDown}
                aria-label="Search course options"
                aria-controls={listId}
                aria-activedescendant={activeOptionId}
                placeholder="Search by code, title or department…"
                autoComplete="off"
                className="h-10 w-full rounded-lg border border-line bg-raised pl-9 pr-3 text-sm text-ink placeholder:text-faint focus:border-brand focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand/25"
              />
            </div>
          </div>

          {filteredGroups.length === 0 && !allowNew && (
            <p role="status" className="px-4 py-5 text-center text-sm text-faint">{needle ? 'No courses match your search.' : 'No courses are available at this campus.'}</p>
          )}
          {filteredGroups.length === 0 && allowNew && needle && (
            <p role="status" className="px-4 pt-3 text-sm text-faint">No courses match your search. You can add a new one below.</p>
          )}

          <div id={listId} role="listbox" aria-labelledby={id} className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {filteredGroups.map((group, groupIndex) => {
              const groupId = `${id}-group-${groupIndex}`;
              return (
                <div key={group.id || 'none'} role="group" aria-labelledby={groupId} className="mb-1 last:mb-0">
                  <p id={groupId} className="sticky top-0 z-[1] rounded-lg bg-surface/95 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-faint backdrop-blur">
                    {group.name}
                  </p>
                  {group.courses.map((course) => {
                    const index = optionIndexes.get(course.id);
                    const selected = value === course.id;
                    const active = activeIndex === index;
                    return (
                      <div
                        key={course.id}
                        id={`${id}-option-${index}`}
                        role="option"
                        aria-selected={selected}
                        data-course-option={course.id}
                        data-active={active || undefined}
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseMove={() => setActiveIndex(index)}
                        onClick={() => choose({ id: course.id })}
                        className={cn(
                          'flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 transition-colors',
                          active ? 'bg-brand-soft' : selected ? 'bg-raised' : 'hover:bg-raised',
                        )}
                      >
                        <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', active || selected ? 'bg-surface text-brand' : 'bg-raised text-faint')}>
                          <BookOpen className="size-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="shrink-0 rounded-md bg-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand">{course.code}</span>
                            <span className="truncate text-sm font-medium text-ink">{course.title}</span>
                          </span>
                          <span className="mt-0.5 block text-xs text-faint">{course.units ?? 3} units</span>
                        </span>
                        {selected && <Check className="size-4 shrink-0 text-brand" aria-hidden="true" />}
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {allowNew && (
              <div
                id={`${id}-option-${optionIndexes.get('new')}`}
                role="option"
                aria-selected={value === 'new'}
                data-course-option="new"
                data-active={activeIndex === optionIndexes.get('new') || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActiveIndex(optionIndexes.get('new'))}
                onClick={() => choose({ id: 'new' })}
                className={cn(
                  'mt-1 flex cursor-pointer items-center gap-3 rounded-xl border-t border-line px-3 py-3 transition-colors',
                  activeIndex === optionIndexes.get('new') ? 'bg-brand-soft' : 'hover:bg-raised',
                )}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand"><Plus className="size-4" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-brand">Add a new course…</span>
                  <span className="block text-xs text-faint">Add the course details below</span>
                </span>
                {value === 'new' && <Check className="size-4 shrink-0 text-brand" aria-hidden="true" />}
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
