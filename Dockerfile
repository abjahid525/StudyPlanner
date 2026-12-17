FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

RUN mkdir -p /data && chown node:node /data
COPY --chown=node:node . .

ENV NODE_ENV=production
ENV PORT=3001
ENV DATABASE_PATH=/data/study-planner.sqlite

USER node
EXPOSE 3001

CMD ["npm", "start"]
