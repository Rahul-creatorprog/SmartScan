# SmartScan Production Container (Node.js + ONNX + Tesseract + Playwright Chromium)
FROM node:22-bookworm-slim

ENV NODE_ENV=production
ENV PORT=3000
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

# Install native build/runtime libs cleanly and Playwright Chromium
COPY package.json package-lock.json /app/
RUN npm ci --omit=dev && \
    npx playwright-core install --with-deps chromium && \
    rm -rf /var/lib/apt/lists/*

# Copy SmartScan application source (node_modules & runtime uploads excluded via .dockerignore)
COPY . /app/

RUN mkdir -p /app/data/uploads /app/browser_automation/portal_configs

EXPOSE 3000

CMD ["node", "preview_server.js"]
