import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Field, Select } from './ui.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

const mounted = [];
function render(node) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  const unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  mounted.push(unmount);
  return container;
}

afterEach(() => {
  while (mounted.length) mounted.pop()();
});

function keyDown(element, key) {
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

describe('shared custom Select', () => {
  it('keeps department-style optgroups divided, readable, and form-compatible', () => {
    const onChange = vi.fn();
    function Example() {
      const [value, setValue] = useState('it-101');
      return (
        <form>
          <Field label="Department">
            <Select name="departmentCourse" value={value} onChange={(event) => { onChange(event.target.value); setValue(event.target.value); }}>
              <optgroup label="Computer Studies">
                <option value="it-101">Introduction to Computing</option>
              </optgroup>
              <optgroup label="Teacher Education">
                <option value="ed-210">Assessment of Learning</option>
              </optgroup>
            </Select>
          </Field>
        </form>
      );
    }

    const container = render(<Example />);
    const trigger = container.querySelector('button[role="combobox"]');
    expect(trigger.textContent).toContain('Introduction to Computing');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    act(() => trigger.click());
    const listbox = document.body.querySelector('[role="listbox"]');
    const groups = [...listbox.querySelectorAll('[role="group"]')];
    expect(groups.map((group) => group.textContent)).toEqual([
      'Computer StudiesIntroduction to Computing',
      'Teacher EducationAssessment of Learning',
    ]);
    expect(groups[1].className).toContain('border-t');
    expect(groups[1].querySelector('p').className).toContain('font-semibold');
    expect(groups[1].querySelector('[role="option"]').className).toContain('text-ink');

    act(() => listbox.querySelector('[data-value="ed-210"]').click());
    expect(onChange).toHaveBeenCalledWith('ed-210');
    expect(trigger.textContent).toContain('Assessment of Learning');
    expect(new FormData(container.querySelector('form')).get('departmentCourse')).toBe('ed-210');
  });

  it('supports arrow-key navigation, skips disabled options, and selects with Enter', () => {
    function Example() {
      const [value, setValue] = useState('first');
      return (
        <Select aria-label="Status" value={value} onChange={(event) => setValue(event.target.value)}>
          <option value="first">First status</option>
          <option value="second">Second status</option>
          <option value="locked" disabled>Unavailable status</option>
        </Select>
      );
    }

    const container = render(<Example />);
    const trigger = container.querySelector('button[role="combobox"]');
    act(() => keyDown(trigger, 'ArrowDown'));
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    act(() => keyDown(trigger, 'ArrowDown'));
    const activeOption = document.getElementById(trigger.getAttribute('aria-activedescendant'));
    expect(activeOption.textContent).toBe('Second status');
    act(() => keyDown(trigger, 'Enter'));
    expect(trigger.textContent).toContain('Second status');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('adds search for long lists and filters options before keyboard selection', () => {
    function Example() {
      const [value, setValue] = useState('course-1');
      return (
        <Select aria-label="Course" value={value} onChange={(event) => setValue(event.target.value)}>
          {Array.from({ length: 12 }, (_, index) => (
            <option key={index} value={`course-${index + 1}`}>Course {String(index + 1).padStart(2, '0')}</option>
          ))}
        </Select>
      );
    }

    const container = render(<Example />);
    act(() => container.querySelector('button[role="combobox"]').click());
    const search = document.body.querySelector('[role="searchbox"]');
    expect(search).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    act(() => {
      setter.call(search, 'Course 10');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const listbox = document.body.querySelector('[role="listbox"]');
    expect([...listbox.querySelectorAll('[role="option"]')].map((option) => option.textContent)).toEqual(['Course 10']);
    act(() => keyDown(search, 'Enter'));
    expect(container.querySelector('button[role="combobox"]').textContent).toContain('Course 10');
  });
});
