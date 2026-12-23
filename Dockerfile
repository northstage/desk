FROM node:24-alpine AS base
WORKDIR /app
COPY server ./server
COPY public ./public
COPY config ./config
COPY tools ./tools
COPY VERSION CHANGELOG.md LICENSE NOTICE README.md SECURITY.md CONTRIBUTING.md CODE_OF_CONDUCT.md ./

FROM base AS test
COPY test ./test
RUN apk add --no-cache git bash
RUN node --test --test-force-exit "test/*.test.mjs"

FROM base AS runtime
ENV DESK_DATA=/data PORT=8080
VOLUME /data
USER node
CMD ["node", "server/main.mjs"]
