// Which optional features this process runs with, as NAMES ONLY. It is logged once at startup so an operator can see what a deployed
// instance is doing (and that, say, the AI service is off) without reading its dashboard. It never returns a value from the
// environment: no URL, no key, no token, no host name. A test feeds it fake secrets and checks none appear.
/**
 * @param {{ aiService: { flags: {}; url: any; secret: any; }; ai: { provider: any; fallbackProviders: any; embeddingProvider: any; }; email: { provider: any; }; rateLimit: { store: any; }; trustProxy: any; cookie: { sameSite: any; }; metricsToken: any; nodeEnv: string; runWorkerInApi: any; serveFrontendFromApi: any; }} env
 */
function describeFeatures(env) {
  const flags = env.aiService?.flags || {};
  const features = {
    aiProvider: env.ai?.provider,
    fallbackProviders: env.ai?.fallbackProviders || [],
    embeddingProvider: env.ai?.embeddingProvider,
    email: env.email?.provider,
    rateLimitStore: env.rateLimit?.store,
    trustProxy: Boolean(env.trustProxy),
    cookieSameSite: env.cookie?.sameSite,
    metrics: env.metricsToken ? 'token-protected' : env.nodeEnv === 'production' ? 'disabled' : 'open (non-production)',
    workerInApi: Boolean(env.runWorkerInApi),
    frontendFromApi: Boolean(env.serveFrontendFromApi),
    aiService: {
      configured: Boolean(env.aiService?.url && env.aiService?.secret),
      enabledCapabilities: Object.entries(flags).filter(([, on]) => on).map(([name]) => name),
    },
  };
  // Settings that are legal but usually a mistake in production. Fixed phrases only, so the log line can never carry a value.
  const warnings = [];
  if (env.nodeEnv === 'production') {
    if (!features.trustProxy) warnings.push('TRUST_PROXY is off: behind a load balancer every user would share one rate limit');
    if (features.rateLimitStore !== 'redis') warnings.push('rate limits are counted in memory, not shared through Redis');
    if (features.email === 'log') warnings.push('email is only logged, not sent');
    if (features.aiProvider === 'stub') warnings.push('AI_PROVIDER is the stub: answers are canned');
  }
  return { ...features, warnings };
}

module.exports = { describeFeatures };
