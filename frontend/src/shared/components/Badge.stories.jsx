import { Badge } from './Badge';

export const Variants = () => (
  <div className="flex flex-wrap gap-2">
    {['neutral', 'success', 'warning', 'danger', 'info', 'ai', 'gradient'].map((variant) => (
      <Badge key={variant} variant={variant}>
        {variant}
      </Badge>
    ))}
  </div>
);
