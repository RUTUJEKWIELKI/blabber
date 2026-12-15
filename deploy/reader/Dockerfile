FROM node:24-bookworm-slim
WORKDIR /renderer
ADD --checksum=sha256:48c71e982a7bfa578df2dd534f26aab915d19e85ea7aa931ea550da25ef30890 https://registry.npmjs.org/playwright-core/-/playwright-core-1.66.0.tgz /tmp/core.tgz
COPY --chmod=444 worker.mjs .
RUN mkdir -p node_modules/playwright-core && tar -xzf /tmp/core.tgz --strip-components=1 -C node_modules/playwright-core && rm /tmp/core.tgz \
 && apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji && rm -rf /var/lib/apt/lists/* \
 && mkdir /run/reader && chown node:node /run/reader
USER node
ENV HOME=/tmp
CMD ["node","worker.mjs"]
