# syntax=docker/dockerfile:1

FROM oven/bun:1.4.5 AS builder
WORKDIR /app

COPY package.json bun.lock tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts

RUN bun install --frozen-lockfile
RUN bun run build:binary

FROM gcr.io/distroless/cc-debian12:nonroot AS runtime
WORKDIR /app

COPY --from=builder /app/dist/cakebase /cakebase

USER nonroot:nonroot
EXPOSE 8080

ENTRYPOINT ["/cakebase"]
CMD ["serve", "--role=all", "--host=0.0.0.0", "--port=8080"]
