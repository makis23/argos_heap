# apps/server/src/services/checks-worker/Dockerfile
# checks-worker — Cloud Run Service (pnpm + turbo monorepo). Same build as feed-data-tool-worker,
# different entrypoint. Build context = repo root:
#   cp apps/server/src/services/checks-worker/Dockerfile Dockerfile
#   gcloud builds submit --tag us-west1-docker.pkg.dev/argos-31415/argos-jobs/checks-worker:latest \
#     --project=argos-31415 --machine-type=e2-highcpu-8 .
#   rm Dockerfile
# Deploy the service with at least 4Gi, to match the runtime heap set in the final stage:
#   gcloud run services update checks-worker --region us-west1 --project argos-31415 --memory 4Gi
# The server's tsc build needs more than Node's default ~2 GB heap, and the default
# Cloud Build machine (~4 GB RAM) can't back a larger one — hence both the ENV below
# and --machine-type.

FROM node:22-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

COPY . .

# Stale incremental-build state makes `tsc --build` skip emit; clear it first.
RUN find . -name "*.tsbuildinfo" -type f -not -path "*/node_modules/*" -delete \
 && rm -rf packages/types/dist apps/server/dist apps/client/dist

ENV NODE_OPTIONS=--max-old-space-size=6144
RUN pnpm install --frozen-lockfile

RUN pnpm --filter ./packages/types exec tsc --build --force \
 && pnpm --filter ./apps/server run build

RUN pnpm prune --prod || true

FROM node:22-slim
ENV NODE_ENV=production

# RUNTIME heap. The build stage's NODE_OPTIONS above does NOT carry into this stage, and without
# this Node sizes the old space at roughly half the container — about 1,037 MB on --memory 2Gi.
# That is what the checks-worker was crashing against: Product Groupings peaks at ~2.3 GB on evo
# PLA US and Brand Terms at ~1.5 GB on Dungarees (statbid/argos#1345).
#
# This value and the service's --memory are a PAIR. Keep the heap comfortably under the
# container, or Node will happily grow past it and be killed by the runtime with no JS error at
# all, which is harder to diagnose than a heap error. 3072 MB of heap belongs with --memory 4Gi.
ENV NODE_OPTIONS=--max-old-space-size=3072

WORKDIR /repo
COPY --from=build /repo .

EXPOSE 8080
# bootstrap loads Secret Manager env, then requires ./index — never point CMD at index.js.
CMD ["node", "apps/server/dist/services/checks-worker/bootstrap.js"]
