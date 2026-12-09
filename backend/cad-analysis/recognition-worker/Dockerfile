ARG NODE_IMAGE=node:24-alpine
FROM ${NODE_IMAGE}
WORKDIR /opt/recognition
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY worker.mjs guest-runtime.mjs source-validation.mjs ./
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/node", "--max-old-space-size=64", "--no-wasm-tier-up", "--v8-pool-size=1", "/opt/recognition/worker.mjs"]
