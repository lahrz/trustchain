FROM node:22-bookworm-slim

ENV NODE_ENV=production
ENV PORT=8080

# Install Python 3 runtime required by server/python_bridge.py, trustchain_proj_d400663e.py, and validation_lab.py
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install

COPY . .

RUN npm run build

EXPOSE 8080

CMD ["npm", "start"]
