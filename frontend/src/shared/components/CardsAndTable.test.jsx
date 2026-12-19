import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CandidateCard } from './CandidateCard';
import { JobCard } from './JobCard';
import { DataTable } from './DataTable';
import { TypewriterText } from './TypewriterText';
import { AnalyticsCard } from './AnalyticsCard';

const inRouter = (
  /** @type {string | number | bigint | boolean | import("react").JSX.Element | Iterable<import("react").ReactNode> | Promise<string | number | bigint | boolean | import("react").ReactPortal | import("react").ReactElement<unknown, string | import("react").JSXElementConstructor<any>> | Iterable<import("react").ReactNode> | null | undefined> | null | undefined} */ ui
) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('CandidateCard', () => {
  const base = {
    id: 'c1',
    name: 'ada lovelace',
    headline: 'Engineer',
    score: 85,
    rank: 2,
    topSkills: ['a', 'b', 'c', 'd', 'e'],
  };

  it('shows the initial, name, headline, rank, a success badge from 80 and at most four skills', () => {
    inRouter(<CandidateCard candidate={base} />);
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ada lovelace' })).toHaveAttribute(
      'href',
      '/app/candidates/c1'
    );
    expect(screen.getByText('Engineer')).toBeInTheDocument();
    expect(screen.getByText('85% match')).toBeInTheDocument();
    expect(screen.getByText('Rank #2')).toBeInTheDocument();
    expect(screen.getAllByText(/^[a-e]$/)).toHaveLength(4);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it.each([
    [85, '85% match'],
    [65, '65% match'],
    [30, '30% match'],
  ])('renders a score of %i', (score, text) => {
    inRouter(<CandidateCard candidate={{ ...base, score }} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('puts the job id in the link, omits rank and skills when absent, shows the status control, and toggles selection', () => {
    const onToggleSelect = vi.fn();
    inRouter(
      <CandidateCard
        candidate={{ id: 'c2', name: 'bo', headline: 'h', score: 10 }}
        jobId="j9"
        selected={false}
        onToggleSelect={onToggleSelect}
        statusControl={<span>STATUS</span>}
      />
    );
    expect(screen.getByRole('link', { name: 'bo' })).toHaveAttribute(
      'href',
      '/app/candidates/c2?jobId=j9'
    );
    expect(screen.queryByText(/Rank #/)).toBeNull();
    expect(screen.getByText('STATUS')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onToggleSelect).toHaveBeenCalledWith('c2');
  });
});

describe('JobCard', () => {
  it('shows title, location, status, match score and applicant count', () => {
    inRouter(
      <JobCard
        to="/app/jobs/1"
        job={{
          title: 'Dev',
          location: 'Berlin',
          status: 'open',
          matchScore: 91,
          applicantCount: 4,
        }}
      />
    );
    expect(screen.getByText('Dev')).toBeInTheDocument();
    expect(screen.getByText(/Berlin/)).toBeInTheDocument();
    expect(screen.getByText('open')).toBeInTheDocument();
    expect(screen.getByText('91% match')).toBeInTheDocument();
    expect(screen.getByText(/4 applicants/)).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/app/jobs/1');
  });

  it('defaults the location to Remote, hides absent badges, accepts zero values and calls onMouseEnter', () => {
    const onMouseEnter = vi.fn();
    inRouter(
      <JobCard
        to="/x"
        onMouseEnter={onMouseEnter}
        job={{ title: 'Ops', matchScore: 0, applicantCount: 0 }}
      />
    );
    expect(screen.getByText(/Remote/)).toBeInTheDocument();
    expect(screen.getByText('0% match')).toBeInTheDocument();
    expect(screen.getByText(/0 applicants/)).toBeInTheDocument();
    expect(screen.queryByText('open')).toBeNull();
    fireEvent.mouseEnter(screen.getByRole('link'));
    expect(onMouseEnter).toHaveBeenCalled();
  });
});

describe('DataTable', () => {
  const columns = [
    { key: 'n', header: 'Name', render: (/** @type {{ name: any; }} */ r) => r.name },
    { key: 'a', header: 'Age', render: (/** @type {{ age: any; }} */ r) => r.age },
  ];

  it('renders a header and one row per item, keyed by _id then id, or by a custom rowKey', () => {
    render(
      <DataTable
        columns={columns}
        data={[
          { _id: 'x', name: 'Ann', age: 30 },
          { id: 'y', name: 'Ben', age: 41 },
        ]}
      />
    );
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText('Ben')).toBeInTheDocument();
    render(<DataTable columns={columns} rowKey={(r) => r.name} data={[{ name: 'Cy', age: 1 }]} />);
    expect(screen.getByText('Cy')).toBeInTheDocument();
  });

  it('shows the default empty state, a custom one, a loading skeleton, and an error with a retry', () => {
    const { unmount } = render(<DataTable columns={columns} data={[]} />);
    expect(screen.getByText('Nothing here yet')).toBeInTheDocument();
    unmount();
    const second = render(<DataTable columns={columns} data={null} empty={<p>custom empty</p>} />);
    expect(screen.getByText('custom empty')).toBeInTheDocument();
    second.unmount();
    const loading = render(
      <DataTable columns={columns} data={[{ id: 1, name: 'x', age: 1 }]} isLoading />
    );
    expect(screen.queryByRole('table')).toBeNull();
    loading.unmount();
    const onRetry = vi.fn();
    render(<DataTable columns={columns} data={[]} error={new Error('boom')} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('TypewriterText', () => {
  afterEach(() => vi.useRealTimers());

  it('reveals the text one character per tick and stops at the end', () => {
    vi.useFakeTimers();
    const { container } = render(<TypewriterText text="hey" speed={10} />);
    expect(container.textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(container.textContent).toBe('h');
    act(() => {
      vi.advanceTimersByTime(40);
    });
    expect(container.textContent).toBe('hey');
  });

  it('shows the whole text at once when inactive', () => {
    const { container } = render(<TypewriterText text="all at once" active={false} />);
    expect(container.textContent).toBe('all at once');
  });
});

describe('AnalyticsCard', () => {
  it('shows label and value, an optional icon, and an up or down trend', () => {
    const Icon = (
      /** @type {import("react").JSX.IntrinsicAttributes & import("react").SVGProps<SVGSVGElement>} */ props
    ) => <svg data-testid="icon" {...props} />;
    const { unmount } = render(
      <AnalyticsCard
        label="Views"
        value={12}
        icon={Icon}
        trend={{ direction: 'up', value: '+3%' }}
      />
    );
    expect(screen.getByText('Views')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByTestId('icon')).toBeInTheDocument();
    expect(screen.getByText('+3%').className).toMatch(/emerald/);
    unmount();
    render(<AnalyticsCard label="Drops" value="7" trend={{ direction: 'down', value: '-2%' }} />);
    expect(screen.queryByTestId('icon')).toBeNull();
    expect(screen.getByText('-2%').className).toMatch(/rose/);
  });

  it('shows no trend line without a trend', () => {
    render(<AnalyticsCard label="Plain" value={1} />);
    expect(screen.queryByText(/%/)).toBeNull();
  });
});
