// Cards arranged by dragging one onto another.
//
// The whole card is the handle: pick it up anywhere and drop it where it belongs. There is no grip
// to find and no arrows beside it. Pointer, touch and keyboard all work:
//
//   - pick a card up and it lifts — a copy of it, level with the pointer and with its shadow thrown
//     further down, follows the pointer — while the place it would land is marked with a dashed
//     silhouette of the card rather than an empty hole;
//   - the other cards slide out of the way as the pointer passes them, so the new order is visible
//     before the card is let go;
//   - let go and the copy settles into the silhouette; the rest of the list is already in place.
//
// A card is also a link. dnd-kit lets a press move a little before it counts as a drag (so a touch
// scroll is never taken for one) and stops the click that follows a real drag, so a plain click
// still opens the card.
import { closestCenter, DndContext, DragOverlay, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Move } from 'lucide-react';
import { useState } from 'react';
import { cn } from './ui.jsx';

// A click that lands while a card is being carried belongs to the drag, not to the card's link.
const stopClick = (e) => e.stopPropagation();

/** One line above the list, telling a person how the cards are arranged. */
export function SortHint() {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-faint">
      <Move className="size-3.5 shrink-0" aria-hidden="true" />
      <span><span className="font-medium text-soft">Drag a card</span> to reorder, or focus one and press Space, then the arrow keys.</span>
    </span>
  );
}

/** Where an id sits in the list, or -1. */
const indexOf = (items, id) => items.findIndex((item) => item.id === id);

const SCREEN_READER_INSTRUCTIONS = 'To arrange the cards, press Space or Enter on a card, move it with the arrow keys, then press Space or Enter again to drop it, or Escape to put it back.';

/**
 * Cards in a grid that can be arranged by dragging. `items` is `[{ id, label, data }]` where
 * `label` is the card's name, read out when it moves. `onMove(from, to)` is called once, on drop,
 * with the positions as the list is displayed.
 */
export function SortableCardList({ items, onMove, render, label = 'Cards', className, itemClassName }) {
  // dnd-kit says what happens to a screen reader; it only has ids to go on, so it is given the names
  // the cards are called, and instructions that match how this list is used.
  const name = (id) => items.find((item) => item.id === id)?.label ?? 'The card';
  const announcements = {
    onDragStart: ({ active }) => `Picked up ${name(active.id)}. Use the arrow keys to move it, Space to drop it, Escape to cancel.`,
    onDragOver: ({ active, over }) => (over ? `${name(active.id)} is over position ${indexOf(items, over.id) + 1} of ${items.length}.` : `${name(active.id)} is not over the list.`),
    onDragEnd: ({ active, over }) => (over ? `${name(active.id)} moved to position ${indexOf(items, over.id) + 1} of ${items.length}.` : `Move cancelled. ${name(active.id)} stays where it was.`),
    onDragCancel: ({ active }) => `Move cancelled. ${name(active.id)} stays where it was.`,
  };
  const sensors = useSensors(
    // Pointer events cover mouse, pen and touch. The distance is what lets a click through.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [activeId, setActiveId] = useState(null);
  const active = activeId === null ? null : items[indexOf(items, activeId)];

  const end = ({ active: carried, over }) => {
    setActiveId(null);
    const from = indexOf(items, carried.id);
    const to = over ? indexOf(items, over.id) : -1;
    // Nothing moved: dnd-kit's own announcement tells the person that.
    if (from < 0 || to < 0 || from === to) return;
    onMove(from, to);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{ announcements, screenReaderInstructions: { draggable: SCREEN_READER_INSTRUCTIONS } }}
      onDragStart={({ active: carried }) => setActiveId(carried.id)}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={end}
    >
      <SortableContext items={items.map((item) => item.id)} strategy={rectSortingStrategy}>
        <ul aria-label={label} className={className}>
          {items.map((item) => (
            <SortableCard key={item.id} id={item.id} label={item.label} className={itemClassName}>
              {render(item.data)}
            </SortableCard>
          ))}
        </ul>
      </SortableContext>
      <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)' }}>
        {active && (
          <div data-drag-copy className="pointer-events-none flex max-h-[calc(100vh-2rem)] cursor-grabbing select-none overflow-hidden rounded-2xl shadow-pop ring-2 ring-brand/40">
            {render(active.data, { overlay: true })}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

/**
 * The place a card occupies. While the card is being carried, the place is left as a dashed
 * silhouette of it — its shape, not an empty hole — until the card lands back in it.
 */
export function SortableCard({ id, label, children, className }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-slot
      className={cn('relative min-w-0 rounded-2xl', className)}
    >
      <div
        // The drag handle is the whole card, and the handlers are on this element. `attributes`
        // carries the keyboard instructions and the live region dnd-kit announces; its `role` is
        // replaced below, because a button's children are not exposed to a screen reader and the
        // card holds the link that opens the class.
        ref={setActivatorNodeRef}
        {...attributes}
        role="group"
        {...listeners}
        onClickCapture={isDragging ? stopClick : undefined}
        className={cn(
          'relative h-full cursor-grab outline-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
          // The card itself is drawn above, following the pointer, so what stays behind is only the
          // silhouette. Drawn at once — no transition: it appears the moment the card is picked up.
          isDragging && 'card-silhouette',
        )}
      >
        {children}
      </div>
      {isDragging && (
        <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 z-40 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full border border-brand/30 bg-surface px-3 py-1.5 text-xs font-semibold text-brand shadow-card">
          <GripVertical className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </span>
      )}
    </li>
  );
}
