import { PricingCard } from '../../shared/components/PricingCard';
import { SectionTitle } from '../../shared/components/SectionTitle';
import { PublicHeader } from './components/PublicHeader';
import { PublicFooter } from './components/PublicFooter';
import { PRICING_PLANS } from './pricingPlans';

export function PricingPage() {
  return (
    <div className="bg-canvas">
      <PublicHeader />
      <main>
        <section className="mx-auto max-w-6xl px-6 pt-20 pb-20">
          <SectionTitle
            as="h1"
            eyebrow="Pricing"
            title="Plans"
            description="Free for job seekers; hiring teams get more on the paid plans."
          />
          <p className="mx-auto mt-4 max-w-2xl text-center text-sm text-slate-600">
            There is no billing yet: every account is free today, and these plans show how the
            product could be packaged.
          </p>

          <h2 className="sr-only">Plans and what each includes</h2>
          <div className="mt-14 grid gap-5 text-left sm:grid-cols-2 lg:grid-cols-4">
            {PRICING_PLANS.map((plan) => (
              <PricingCard key={plan.id} plan={plan} />
            ))}
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
