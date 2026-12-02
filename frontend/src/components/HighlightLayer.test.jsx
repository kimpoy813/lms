import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import HighlightLayer from './HighlightLayer.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root;
let container;
let text;
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); text?.remove(); });
it.each(['yellow', 'green', 'blue', 'pink'])('paints %s and sends recolour changes for persistence', async (colour) => {
  container = document.createElement('div'); text = document.createElement('div');
  text.textContent = 'Routers connect different networks together.';
  document.body.append(container, text);
  root = createRoot(container);
  const onRecolour = vi.fn();
  await act(async () => root.render(<HighlightLayer rootEl={text} highlights={[{ id: 'h1', quote: 'different networks', colour, note: 'Remember this' }]} onRecolour={onRecolour} />));
  const mark = text.querySelector('mark');
  expect(mark.getAttribute('data-highlight-colour')).toBe(colour);
  await act(async () => mark.click());
  const blue = container.querySelector('button[aria-label="Blue"]');
  await act(async () => blue.click());
  expect(onRecolour).toHaveBeenCalledWith({ id: 'h1', colour: 'blue', note: 'Remember this' });
});
