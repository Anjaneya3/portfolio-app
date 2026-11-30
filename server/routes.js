
import express from "express";
import rateLimit from "express-rate-limit";
import { COLLECTIONS } from "./content.js";
import { HttpError } from "./errors.js";
import { saveUpload } from "./uploads.js";

function checkCollection(name) {
  if (!COLLECTIONS[name]) {
    throw new HttpError(404, "Unknown section.");
  }

  return name;
}

export function createRouter({ store, auth }) {
  const router = express.Router();

  // Limit admin login attempts.
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "Too many sign-in attempts. Wait 15 minutes and try again.",
    },
  });

  // Limit visitor contact messages.
  const messageLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "You've sent several messages recently. Try again in a few minutes.",
    },
  });

  // --------------------------------
  // Public portfolio content
  // --------------------------------

  router.get("/content", auth.optionalAuth, async (req, res) => {
    const content = await store.getContent({
      includeHidden: Boolean(req.user),
    });

    res.json(content);
  });

  // --------------------------------
  // Authentication
  // --------------------------------

  // Check current login status.
  router.get("/auth/me", auth.optionalAuth, (req, res) => {
    res.json({
      user: req.user
        ? {
            id: req.user.id,
            email: req.user.email,
          }
        : null,
    });
  });

  // Admin login using Supabase Auth.
  router.post("/auth/login", loginLimiter, async (req, res) => {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");

    if (!email || !password) {
      res.status(400).json({
        error: "Enter your email and password.",
      });
      return;
    }

    const { data, error } = await auth.signIn(email, password);

    if (error || !data.session || !data.user) {
      res.status(401).json({
        error: "Invalid email or password.",
      });
      return;
    }

    auth.setSession(res, data.session);

    res.json({
      user: {
        id: data.user.id,
        email: data.user.email,
      },
    });
  });

  // Admin logout.
  router.post("/auth/logout", async (req, res) => {
    await auth.logout(req, res);

    res.json({
      ok: true,
    });
  });

  // --------------------------------
  // Profile management
  // --------------------------------

  router.put("/profile", auth.requireAuth, async (req, res) => {
    const profile = await store.updateProfile(req.body);

    res.json({ profile });
  });

  // --------------------------------
  // Visitor messages
  // --------------------------------

  router.post("/messages", messageLimiter, async (req, res) => {
    await store.createMessage(req.body);

    res.status(201).json({
      ok: true,
    });
  });

  // Get visitor messages (admin only).
  router.get("/messages", auth.requireAuth, async (req, res) => {
    const messages = await store.listMessages();

    res.json({ messages });
  });

  // Delete visitor message (admin only).
  router.delete("/messages/:id", auth.requireAuth, async (req, res) => {
    await store.deleteMessage(req.params.id);

    res.json({
      ok: true,
    });
  });

  // --------------------------------
  // File uploads using Supabase Storage
  // --------------------------------

  router.put(
    "/uploads/:kind",
    auth.requireAuth,
    express.raw({
      type: ["image/*", "application/pdf"],
      limit: "6mb",
    }),
    async (req, res) => {
      const url = await saveUpload({
        kind: req.params.kind,
        body: req.body,
      });

      res.json({ url });
    }
  );

  // --------------------------------
  // Reorder portfolio collections
  // --------------------------------

  router.post(
    "/:collection/reorder",
    auth.requireAuth,
    async (req, res) => {
      await store.reorder(
        checkCollection(req.params.collection),
        req.body?.ids
      );

      res.json({
        ok: true,
      });
    }
  );

  // --------------------------------
  // Create portfolio item
  // --------------------------------

  router.post("/:collection", auth.requireAuth, async (req, res) => {
    const item = await store.createItem(
      checkCollection(req.params.collection),
      req.body
    );

    res.status(201).json({ item });
  });

  // --------------------------------
  // Update portfolio item
  // --------------------------------

  router.put("/:collection/:id", auth.requireAuth, async (req, res) => {
    const item = await store.updateItem(
      checkCollection(req.params.collection),
      req.params.id,
      req.body
    );

    res.json({ item });
  });

  // --------------------------------
  // Delete portfolio item
  // --------------------------------

  router.delete("/:collection/:id", auth.requireAuth, async (req, res) => {
    await store.deleteItem(
      checkCollection(req.params.collection),
      req.params.id
    );

    res.json({
      ok: true,
    });
  });

  return router;
}
