# Dùng node:22-slim vì proxy chỉ cần fetch có sẵn, không cài thêm gì
FROM node:22-slim

WORKDIR /app
COPY proxy.mjs .

ENV PORT=8080
EXPOSE 8080

CMD ["node", "proxy.mjs"]
