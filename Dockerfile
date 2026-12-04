FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev && mkdir -p public
COPY server.js ./
COPY index.html passport.html service-registration.html janhit.html aadhaar.html free.html silver.html gold.html aeps.html ./public/
ENV NODE_ENV=production
EXPOSE 10000
CMD ["npm","start"]
