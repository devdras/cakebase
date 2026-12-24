# Phase 2 Tasks — Exact File Ownership & Shared Contracts

## Workstream 2A: Auth, RLS, Branch Sink Emailer & Security Middleware (`packages/auth/**`, `packages/server/src/middleware/security.ts`, `packages/server/src/routes/auth.ts`)

- **Owner:** Worker 2A
- **Files:**
  - `packages/auth/src/password.ts`
  - `packages/auth/src/jwt.ts`
  - `packages/auth/src/oauth.ts`
  - `packages/auth/src/webauthn.ts`
  - `packages/auth/src/totp.ts`
  - `packages/auth/src/rls.ts`
  - `packages/auth/src/email.ts`
  - `packages/auth/src/service.ts`
  - `packages/auth/src/index.ts`
  - `packages/auth/test/*.test.ts`
  - `packages/server/src/middleware/security.ts`
  - `packages/server/src/routes/auth.ts`

## Workstream 2B: Storage, `Bun.Image` Pipeline & ClamAV Quarantine (`packages/storage/**`, `packages/server/src/routes/storage.ts`)

- **Owner:** Worker 2B
- **Files:**
  - `packages/storage/src/types.ts`
  - `packages/storage/src/magic.ts`
  - `packages/storage/src/adapters.ts`
  - `packages/storage/src/clamav.ts`
  - `packages/storage/src/image-pipeline.ts`
  - `packages/storage/src/service.ts`
  - `packages/storage/src/index.ts`
  - `packages/storage/test/*.test.ts`
  - `packages/server/src/routes/storage.ts`

## Workstream 2C: Durable Queues, Cron, Workflows & `@cakebase/rpc` (`packages/queue/**`, `packages/rpc/**`, `packages/server/src/routes/rpc-queue.ts`)

- **Owner:** Worker 2C
- **Files:**
  - `packages/queue/src/types.ts`
  - `packages/queue/src/backends.ts`
  - `packages/queue/src/queue.ts`
  - `packages/queue/src/cron.ts`
  - `packages/queue/src/workflow.ts`
  - `packages/queue/src/index.ts`
  - `packages/queue/test/*.test.ts`
  - `packages/rpc/src/types.ts`
  - `packages/rpc/src/define.ts`
  - `packages/rpc/src/registry.ts`
  - `packages/rpc/src/loader.ts`
  - `packages/rpc/src/codegen.ts`
  - `packages/rpc/src/index.ts`
  - `packages/rpc/test/*.test.ts`
  - `packages/server/src/routes/rpc-queue.ts`

## Shared Public Contracts

- Do NOT edit `packages/server/src/server.ts`, `packages/server/src/index.ts`, or `packages/core/src/*` — the Orchestrator wires the 3 route registrars (`registerAuthRoutes`, `registerStorageRoutes`, `registerRpcQueueRoutes`) and `createSecurityMiddleware` after all 3 workers complete.
- Every route registrar exports `register<Name>Routes(router: Router, deps: ...)`.
- `AuthService`: `init()`, `register()`, `login()`, `refresh()`, `logout()`, `verifyAccessToken(token, expectedBranch)`, `createOrg()`, `addOrgMember()`, `listOrgs()`, `createApiKey()`, `verifyApiKey()`, `setupTotp()`, `verifyTotp()`, `createWebAuthnChallenge()`, `verifyWebAuthnRegistration()`, `verifyWebAuthnAssertion()`, `createOAuthAuthUrl()`, `handleOAuthCallback()`, `sendEmail()`.
- `evaluateRls(expression, ctx: { auth?: { userId, role, orgIds, tenantId, branch, claims }; row?: Record<string, unknown>; input?: Record<string, unknown> }): boolean` — safe AST parser/evaluator with ZERO `eval`/`new Function`.
- `StorageService`: `init()`, `putObject()`, `getObject()`, `deleteObject()`, `listObjects()`, `createPresignedUpload()`, `scanObject()`, `renderImage()`, `signRenderUrl()`.
- `CakebaseQueue`: `enqueue()`, `registerWorker()`, `tick()`, `start()`, `stop()`, `listDlq()`, `replayDlqJob()`, `getJob()`, `stats()`.
- `WorkflowEngine`: `register()`, `trigger()`, `sendEvent()`, `tick()`, `start()`, `stop()`, `getRun()`, `listRuns()`, `listSteps()`.
- `@cakebase/rpc`: `defineRpc()`, `defineWorkflow()`, `RpcRegistry`, `loadFunctionsFromDir()`, `generateRpcClientTypes()`.
