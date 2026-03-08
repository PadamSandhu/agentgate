FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --no-package-lock

COPY . .
RUN npm run build

EXPOSE 3000 4001

CMD ["sh", "-c", "node --experimental-strip-types src/server/index.ts & npm run start"]
