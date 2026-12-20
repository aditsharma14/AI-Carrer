import { Card, CardHeader } from './Card';
import { CardSkeleton } from './Skeleton';

export const Basic = () => (
  <Card className="max-w-md">
    <CardHeader title="Resume score" description="How well this resume matches the role" />
    <p className="text-sm text-slate-600">Card content goes here.</p>
  </Card>
);

export const Loading = () => (
  <div className="max-w-md">
    <CardSkeleton />
  </div>
);
