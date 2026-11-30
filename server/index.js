
import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createContentStore } from "./content.js";
import { createRouter } from "./routes.js";
import { createAuth } from "./security.js";

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(serverDir, "..");
const distDir = path.join(projectDir, "dist");

const isProduction = process.env.NODE_ENV === "production";

// Initialize Supabase authentication.
const auth = createAuth(null, isProduction);

// Initialize Supabase portfolio content.
const store = createContentStore(
  path.join(serverDir, "seed", "content.json")
);

// Initialize portfolio data before starting the server.
await store.seedIfEmpty();

const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);

// Security configuration.
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        "default-src": ["'self'"],
        "script-src": ["'self'"],
        "style-src": [
          "'self'",
          "'unsafe-inline'",
          "https://fonts.googleapis.com",
        ],
        "font-src": [
          "'self'",
          "https://fonts.gstatic.com",
          "data:",
        ],
        "img-src": [
          "'self'",
          "data:",
          "blob:",
          "https:",
        ],
        "connect-src": ["'self'"],
        "object-src": ["'none'"],
        "frame-ancestors": ["'none'"],
        "upgrade-insecure-requests": null,
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(cookieParser());
app.use(express.json({ limit: "100kb" }));

// API routes.
app.use("/api", createRouter({ store, auth }));

app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found." });
});

// Serve the built frontend in production.
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));

  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return next();
    }

    res.sendFile(path.join(distDir, "index.html"));
  });
}

// Handle unknown routes.
app.use((req, res) => {
  res.status(404).json({ error: "Not found." });
});

// Central error handler.
app.use((error, req, res, _next) => {
  if (res.headersSent) return;

  const status = error.status || error.statusCode || 500;
  let message = error.message;

  if (error.type === "entity.too.large") {
    message = "That file is too large. The limit is 6 MB.";
  }

  if (error.type === "entity.parse.failed") {
    message = "The request couldn't be read. Try again.";
  }

  if (status >= 500) {
    console.error(error);
    message = "Something went wrong on the server.";
  }

  res.status(status).json({ error: message });
});

// Start server.
const port = Number(process.env.PORT) || 3001;

app.listen(port, () => {
  console.log(`Portfolio server running on http://localhost:${port}`);
});
