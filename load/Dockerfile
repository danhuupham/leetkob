FROM node:22.13.0-bookworm-slim
WORKDIR /load
COPY run.ts .
ENTRYPOINT ["node", "--experimental-strip-types", "run.ts"]
