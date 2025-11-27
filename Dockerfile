# Use a lightweight Node.js image
FROM node:18-slim

# Install GIT (Crucial: The agent needs this to clone repos)
RUN apt-get update && apt-get install -y git

# Set the working directory inside the container
WORKDIR /app

# Copy package files first (for better caching)
COPY package*.json ./

# Install dependencies
RUN npm install

# Copy the rest of the code
COPY . .

# Compile TypeScript (if using a build step) or just run source
# We will use the existing start script
CMD ["npm", "start"]