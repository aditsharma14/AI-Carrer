import { Inbox } from 'lucide-react';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { Button } from './Button';
import { Skeleton } from './Skeleton';

export const Empty = () => (
  <EmptyState
    icon={Inbox}
    title="No resumes yet"
    description="Upload a PDF or DOCX, or build one from scratch."
    action={<Button>Upload a resume</Button>}
  />
);

export const Failed = () => <ErrorState title="Couldn't load your resumes" onRetry={() => {}} />;

export const Loading = () => (
  <div className="max-w-sm space-y-3">
    <Skeleton className="h-4 w-1/3" />
    <Skeleton className="h-3 w-2/3" />
    <Skeleton className="h-3 w-1/2" />
  </div>
);
