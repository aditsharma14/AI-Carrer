import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SimpleChart } from './SimpleChart';

const stages = [
  { stage: 'Applied', count: 12 },
  { stage: 'Screening', count: 7 },
  { stage: 'Offer', count: 0 },
];

describe('SimpleChart', () => {
  it('draws one bar per point, names the chart, and gives a screen reader the same numbers as a table', () => {
    const { container } = render(
      <SimpleChart
        kind="bar"
        data={stages}
        xKey="stage"
        yKey="count"
        color="#4f46e5"
        label="Applicants by hiring stage"
      />
    );
    expect(screen.getByRole('img', { name: 'Applicants by hiring stage' })).toBeInTheDocument();
    expect(container.querySelectorAll('rect')).toHaveLength(3);
    expect(screen.getByRole('cell', { name: 'Screening' }).nextSibling).toHaveTextContent('7');
    expect(/** @type {Element} */ (container.querySelector('title'))).toHaveTextContent(
      'Applied: 12'
    );
  });

  it('draws a line through the points of a series, and an empty series draws no line and no error', () => {
    const points = [
      { month: 'Jan', avgDays: 20 },
      { month: 'Feb', avgDays: 14.5 },
    ];
    const { container, rerender } = render(
      <SimpleChart
        kind="line"
        data={points}
        xKey="month"
        yKey="avgDays"
        color="#7c3aed"
        label="Days to hire"
      />
    );
    expect(
      /** @type {Element} */ (container.querySelector('polyline'))
        .getAttribute('points')
        ?.split(' ')
    ).toHaveLength(2);
    rerender(
      <SimpleChart
        kind="line"
        data={[]}
        xKey="month"
        yKey="avgDays"
        color="#7c3aed"
        label="Days to hire"
      />
    );
    expect(container.querySelector('polyline')).toBeNull();
  });

  it('keeps every bar inside the drawing, also when every value is zero', () => {
    const { container } = render(
      <SimpleChart
        kind="bar"
        data={[{ stage: 'A', count: 0 }]}
        xKey="stage"
        yKey="count"
        color="#000"
        label="Empty"
      />
    );
    expect(
      Number(/** @type {Element} */ (container.querySelector('rect')).getAttribute('height'))
    ).toBeGreaterThanOrEqual(0);
  });
});
