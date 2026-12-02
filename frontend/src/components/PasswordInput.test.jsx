import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { Field, PasswordInput } from './ui.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root;
let container;
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); });
it('toggles visibility without changing the password, submitting, or losing field accessibility', async () => {
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
  function Form() {
    const [password, setPassword] = useState('A long secret phrase');
    return <form><Field label="Password" error="Example error"><PasswordInput required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field><PasswordInput aria-label="Repeat password" /></form>;
  }
  await act(async () => root.render(<Form />));
  const input = container.querySelector('input');
  const toggle = container.querySelector('button');
  expect(input.type).toBe('password');
  expect(input.autocomplete).toBe('new-password');
  expect(container.querySelector('label').htmlFor).toBe(input.id);
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(toggle.type).toBe('button');
  await act(async () => toggle.click());
  expect(input.type).toBe('text');
  expect(input.value).toBe('A long secret phrase');
  expect(toggle.getAttribute('aria-label')).toBe('Hide password');
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelectorAll('input')[1].type).toBe('password');
  await act(async () => toggle.click());
  expect(input.type).toBe('password');
});
