import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Button } from './Button';

export const Variants = () => (
  <div className="flex flex-wrap items-center gap-3">
    <Button>Primary</Button>
    <Button variant="secondary">Secondary</Button>
    <Button variant="ghost">Ghost</Button>
    <Button variant="destructive">Destructive</Button>
  </div>
);

export const Sizes = () => (
  <div className="flex flex-wrap items-center gap-3">
    <Button size="sm">Small</Button>
    <Button size="md">Medium</Button>
    <Button size="lg">Large</Button>
  </div>
);

export const States = () => (
  <div className="flex flex-wrap items-center gap-3">
    <Button loading>Saving</Button>
    <Button disabled>Disabled</Button>
    <Button>
      With icon <ArrowRight size={16} aria-hidden="true" />
    </Button>
  </div>
);

export const AsLink = () => (
  <Button as={Link} to="/signup">
    Renders a link
  </Button>
);
