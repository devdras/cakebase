# Realtime Blog + Media CMS (PocketBase Redo on Cakebase)

A redo of PocketBase's iconic Realtime Blog + Media CMS built in **Cakebase Appliance Mode** (`cakebase.toml` + `collections/*.toml` + `functions/*.ts`).

## Architecture Comparison

| Capability         | PocketBase Blog (Go + JS hooks)       | Cakebase Realtime Blog (Bun 1.5)                                                                       |
| ------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Configuration      | Admin UI SQLite state / JS migrations | Declarative `cakebase.toml` + `collections/*.toml` loaded from disk                                    |
| Row-Level Security | PocketBase filter string rules        | Compiled AST RLS (`row.status == 'published' \|\| row.author_id == auth.userId \|\| hasRole('admin')`) |
| Media Security     | Direct disk storage                   | Magic-byte validation + quarantine (`423`) + ClamAV `zINSTREAM` scan (`clean` / `infected`)            |
| Image Optimization | Go imaging / basic thumb params       | Native `Bun.Image` pipeline serving resized WebP/JPEG/PNG (`RIFF`) with `Accept` negotiation           |
| Localization       | Roll-your-own JSON files              | Built-in i18n bundles with fallback chain (`fr-CA → fr → en`)                                          |
| Realtime Feed      | PocketBase SSE collections            | Live SSE streams `/v1/realtime/collections/posts` & `/v1/realtime/collections/comments`                |
| Server Functions   | Embedded Goja JS hooks                | Dynamically loaded Bun TypeScript RPCs (`functions/blog.ts`: `publishPost`, `getBlogStats`)            |

## Commands

Run locally:

```bash
bun run examples/pocketbase-realtime-blog/src/server.ts
# Blog CMS: http://127.0.0.1:8092
```

Run tests & checks:

```bash
bun test examples/pocketbase-realtime-blog
bun check -p examples/pocketbase-realtime-blog
bun lint examples/pocketbase-realtime-blog
```
