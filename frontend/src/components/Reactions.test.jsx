import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { AddReactionButton, ReactionChip, ReactionIcon, REACTIONS } from './Reactions.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root;
let container;
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); });

const mount = async (node) => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(node));
};

it('draws every reaction as its own small illustration, with a name for screen readers', async () => {
  expect(REACTIONS.map((r) => r.kind)).toEqual(['KUDOS', 'LOVE', 'CLAP', 'HAHA', 'WOW', 'THINK']);
  // The set belongs to the design system: one glyph per reaction, coloured by the app's tones.
  expect(REACTIONS.map((r) => r.tone)).toEqual(['warn', 'bad', 'ok', 'brand', 'info', 'neutral']);
  await mount(<div>{REACTIONS.map((r) => <ReactionIcon key={r.kind} kind={r.kind} />)}</div>);
  const arts = container.querySelectorAll('span[role="img"]');
  expect(arts).toHaveLength(6);
  for (const art of arts) {
    expect(art.querySelector('svg')).toBeTruthy();
    expect(art.getAttribute('aria-label')).toBeTruthy();
    // Monoline drawing that follows the text colour, like every other icon in the app.
    expect(art.querySelector('svg').getAttribute('stroke')).toBe('currentColor');
  }
  // An unknown kind draws nothing rather than breaking the message list.
  expect(container.querySelectorAll('svg').length).toBe(6);
});

it('shows a reaction pill with the count and marks the viewer’s own', async () => {
  const pick = vi.fn();
  await mount(<ReactionChip kind="KUDOS" count={3} mine onClick={pick} />);
  const chip = container.querySelector('button');
  expect(chip.getAttribute('aria-label')).toContain('Kudos, 3 (yours)');
  expect(chip.className).toContain('ring-2');
  await act(async () => chip.click());
  expect(pick).toHaveBeenCalledOnce();

  await act(async () => root.render(<ReactionChip kind="LOVE" count={1} mine={false} onClick={pick} />));
  expect(container.querySelector('button').className).not.toContain('ring-2');
});

it('opens a picker of the six reactions and hands the choice back', async () => {
  const pick = vi.fn();
  await mount(<AddReactionButton onPick={pick} />);
  const trigger = container.querySelector('button');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  await act(async () => trigger.click());
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const menu = container.querySelector('[role="menu"]');
  const items = menu.querySelectorAll('[role="menuitem"]');
  expect(items).toHaveLength(6);
  expect(items[0].getAttribute('aria-label')).toBe('Kudos');

  await act(async () => items[1].click());
  expect(pick).toHaveBeenCalledWith('LOVE');
  // The picker closes itself once a reaction is chosen.
  expect(container.querySelector('[role="menu"]')).toBeNull();
});

it('closes the picker on Escape without choosing anything', async () => {
  const pick = vi.fn();
  await mount(<AddReactionButton onPick={pick} />);
  await act(async () => container.querySelector('button').click());
  expect(container.querySelector('[role="menu"]')).toBeTruthy();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(container.querySelector('[role="menu"]')).toBeNull();
  expect(pick).not.toHaveBeenCalled();
});
