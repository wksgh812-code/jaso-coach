# 헤드리스 Chromium 이 포함된 공식 Playwright 이미지 (package.json 의 playwright 버전과 일치해야 함)
FROM mcr.microsoft.com/playwright:v1.63.0-noble
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
RUN chown -R pwuser:pwuser /app
USER pwuser
EXPOSE 3000
CMD ["node", "server.js"]
