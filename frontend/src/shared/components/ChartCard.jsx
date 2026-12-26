import { Card, CardHeader } from './Card';

// Wraps any chart in the standard card shell (title + description)
// so analytics pages never hand-roll chart card markup. Composes the real
// Card instead of a second hardcoded copy of its shell (see AnalyticsCard.jsx).
/**
 * @param {{ title: any; description: any; height?: number; children: import('react').ReactNode }} props
 */
export function ChartCard(/** @type {any} */ { title, description, height = 260, children }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <div style={{ height }} className="min-w-0 overflow-hidden">
        {children}
      </div>
    </Card>
  );
}
