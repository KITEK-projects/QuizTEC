FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package*.json ./
FROM base AS build
RUN --mount=type=cache,target=/root/.npm npm ci
COPY Fun.jsx gameRules.js Excel.jsx Tools.jsx scoring.js Rich.jsx markdown.js index.html main.jsx style.css demo.json ./
COPY public public
RUN npm run build
FROM base
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev && mkdir data && chown node:node data
COPY --from=build /app/dist dist
COPY avatar.js gameRules.js scoring.js media.js markdown.js profanity.js scan.js db.js server.js quiz.js demo.json ./
COPY scripts/backup.mjs scripts/backup.mjs
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --start-period=10s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","server.js"]
