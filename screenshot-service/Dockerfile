# Microsoft's Playwright image: Node plus Chromium and its system libraries.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
WORKDIR /app/screenshot-service
COPY screenshot-service/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY screenshot-service/server.mjs screenshot-service/slideFit.mjs ./
COPY athena-desktop/assets/visual*.js athena-desktop/assets/visuals.css /app/athena-desktop/assets/
COPY athena-desktop/assets/fonts /app/athena-desktop/assets/fonts
ENV PORT=8080
EXPOSE 8080
USER pwuser
CMD ["node", "server.mjs"]
