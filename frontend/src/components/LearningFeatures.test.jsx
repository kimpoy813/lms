import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LearningFeaturesEditor, LearningVisual, QuickCheck } from './LearningFeatures.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container;
let root;

function render(node) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
  return container;
}

beforeEach(() => {
  container = null;
  root = null;
});

afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
});

describe('interactive module learning features', () => {
  it('renders a labelled, responsive SVG pathway with accessible step text', () => {
    const view = render(<LearningVisual visual={{
      title: 'From light to glucose',
      description: 'A simplified energy pathway.',
      steps: ['Capture light energy', 'Build glucose', 'Store chemical energy'],
    }} />);

    expect(view.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toBe('From light to glucose: Capture light energy, then Build glucose, then Store chemical energy');
    expect(view.querySelectorAll('svg[role="img"] rect')).toHaveLength(3);
    expect([...view.querySelectorAll('.sr-only li')].map((item) => item.textContent)).toEqual(['Capture light energy', 'Build glucose', 'Store chemical energy']);
    expect(view.querySelector('[role="region"][tabindex="0"]')).not.toBeNull();
  });

  it('checks a learner response and reveals clear, ungraded feedback', () => {
    const view = render(<QuickCheck check={{
      prompt: 'Where does glycolysis occur?',
      options: ['In the cytoplasm', 'In the mitochondrial matrix', 'In the nucleus'],
      correctIndex: 0,
      explanation: 'Glycolysis takes place in the cytoplasm.',
    }} />);

    const radios = [...view.querySelectorAll('input[type="radio"]')];
    const checkButton = [...view.querySelectorAll('button')].find((button) => button.textContent.includes('Check answer'));
    expect(checkButton.disabled).toBe(true);
    act(() => radios[1].click());
    expect(checkButton.disabled).toBe(false);
    act(() => checkButton.click());
    expect(view.textContent).toContain('Not quite. The best answer is “In the cytoplasm”.');
    expect(view.textContent).toContain('Glycolysis takes place in the cytoplasm.');
    expect(view.querySelector('[role="status"]').getAttribute('aria-live')).toBe('polite');

    const retry = [...view.querySelectorAll('button')].find((button) => button.textContent.includes('Try again'));
    act(() => retry.click());
    expect(view.querySelector('[role="status"]')).toBeNull();
    expect(view.querySelector('input[type="radio"]:checked')).toBeNull();
  });

  it('renders varied textbook graphics, uploaded images, and sandboxed SVG illustrations', () => {
    const view = render(
      <div>
        <LearningVisual visual={{ type: 'comparison', title: 'TCP vs UDP', columns: [{ heading: 'TCP', points: ['Ordered'] }, { heading: 'UDP', points: ['Fast'] }] }} />
        <LearningVisual visual={{ type: 'cycle', title: 'Water cycle', center: 'H2O', items: [{ label: 'Evaporation' }, { label: 'Condensation' }, { label: 'Rain' }] }} />
        <LearningVisual visual={{ type: 'hierarchy', title: 'Types', root: { label: 'Numbers' }, branches: [{ label: 'int', children: ['42'] }, { label: 'float' }] }} />
        <LearningVisual visual={{ type: 'layers', title: 'Stack', style: 'pyramid', layers: [{ label: 'Top' }, { label: 'Mid' }, { label: 'Base' }] }} />
        <LearningVisual visual={{ type: 'concept_map', title: 'Cell map', center: { label: 'Cell' }, nodes: [{ label: 'Nucleus', relation: 'controls' }, { label: 'Membrane' }, { label: 'ATP' }] }} />
        <LearningVisual visual={{ type: 'timeline', title: 'History', events: [{ label: '1991', title: 'Web' }, { label: '1995', title: 'JS' }] }} />
        <LearningVisual visual={{ type: 'chart', title: 'Energy', unit: 'ATP', bars: [{ label: 'Glycolysis', value: 2 }, { label: 'ETC', value: 28 }] }} />
        <LearningVisual visual={{ type: 'image', title: 'Cell photo', fileId: 'cfile_img_999', alt: 'Plant cell', caption: 'Cross section' }} />
        <LearningVisual visual={{ type: 'illustration', title: 'Safe box', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><rect width="40" height="40" fill="#4f46e5"/><circle cx="70" cy="30" r="15" fill="#059669"/></svg>', alt: 'Box and circle' }} />
        <LearningVisual visual={{ type: 'illustration', title: 'Blocked svg', svg: '<svg viewBox="0 0 100 60"><script>alert(1)</script><rect width="10" height="10"/><circle cx="20" cy="20" r="5"/></svg>' }} />
      </div>,
    );

    expect(view.textContent).toContain('TCP vs UDP');
    expect(view.textContent).toContain('Water cycle');
    expect(view.textContent).toContain('28 ATP');
    expect(view.querySelector('img[alt="Plant cell"]')?.getAttribute('src')).toBe('/api/files/cfile_img_999/view');
    expect(view.querySelector('img[alt="Box and circle"]')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(view.textContent).not.toContain('Blocked svg');
  });

  it('lets teachers choose a graphic layout from the empty state and switch styles', () => {
    function Harness() {
      const [visual, setVisual] = useState(null);
      return <LearningFeaturesEditor visual={visual} selfCheck={null} onChange={(patch) => { if ('visual' in patch) setVisual(patch.visual); }} />;
    }
    const view = render(<Harness />);
    expect(view.textContent).toContain('Upload image or diagram');
    const compBtn = [...view.querySelectorAll('button')].find((b) => b.textContent.includes('Comparison'));
    act(() => compBtn.click());
    expect(view.textContent).toContain('Comparing two approaches');

    const removeBtn = [...view.querySelectorAll('button')].find((b) => b.textContent.includes('Remove'));
    act(() => removeBtn.click());
    expect(view.textContent).toContain('Upload image or diagram');
  });
});
