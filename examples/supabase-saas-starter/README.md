# Cakebase SaaS Starter (Supabase + Stripe SaaS Starter Redo)

A single-binary replacement for `vercel/nextjs-subscription-payments` / Supabase SaaS Starter, bundling:

- **Argon2id Auth + TOTP MFA + Rotating Refresh Tokens** (with reuse family revocation) + **S2S API Keys**
- **Durable Trial -> Paid Workflow** (`defineWorkflow` `"subscriptionLifecycle"`: `step.run` -> `step.sleep` -> `step.waitForEvent("stripe/invoice.paid")`)
- **Explicit RPC** (`completeCheckoutWebhook`) forwarding Stripe payment events to resume waiting workflows
- **Avatar Pipeline**: magic-byte check -> quarantine `423` -> ClamAV TCP scan -> native **`Bun.Image`** WebP resize
- **AI Gateway**: versioned prompt `"copilot"` + hard per-tenant token budget cap (`429` before upstream fetch!)
- **OpenFeature Flags + 5xx Auto-Rollback Alert**: rolls back `ai_assistant` automatically on OTLP 5xx spikes
- **Onboarding Tours**: Userlane-style `"welcome-saas"` tour served via `/v1/tours/active`

## Comparison: Supabase + Stripe SaaS Starter vs Cakebase

| Capability                  | Supabase + Stripe + Next.js Starter                        | Cakebase SaaS Starter                                                        |
| --------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Auth, MFA & S2S Keys        | GoTrue + custom MFA tables + separate key hash logic       | Built-in Argon2id, TOTP MFA, rotating refresh tokens & API keys              |
| Trial -> Paid lifecycle     | Cron job + Stripe Edge Functions + fragile webhook retries | Durable `defineWorkflow` (`step.run` -> `step.sleep` -> `step.waitForEvent`) |
| File uploads & avatars      | Supabase Storage + external virus scan + `sharp`           | Local/S3 storage + ClamAV quarantine (`423`) + native `Bun.Image` WebP       |
| AI Copilot & budgets        | External AI SDK + manual Redis rate limits                 | Built-in AI Gateway + versioned prompts + hard token cap (`429`)             |
| Feature flags & kill-switch | LaunchDarkly / PostHog + PagerDuty webhook                 | Built-in OpenFeature OFREP flags + OTLP 5xx alert auto-rollback              |
| Onboarding tours            | Third-party Userlane / Appcues SaaS                        | Built-in `/v1/tours/active` & progress tracking                              |
| Local runtime               | Next.js + Supabase Docker + Stripe CLI                     | Single Bun 1.5 process (`bun run src/server.ts`)                             |

## Run & Test

```bash
# Start SaaS Starter server (:8094)
bun run examples/supabase-saas-starter/src/server.ts

# Run comprehensive E2E test suite
bun test examples/supabase-saas-starter

# Typecheck & lint
bun check -p examples/supabase-saas-starter
bun lint examples/supabase-saas-starter
```
