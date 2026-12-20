import { Input } from './Input';

export const Default = () => <Input label="Email" name="email" placeholder="you@example.com" />;
export const WithHelp = () => (
  <Input label="Password" name="password" type="password" helperText="At least 8 characters" />
);
export const WithError = () => (
  <Input label="Email" name="email-error" defaultValue="not-an-email" error="Enter a valid email" />
);
export const Disabled = () => (
  <Input label="Organization" name="org" defaultValue="Acme" disabled />
);
