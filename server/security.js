
import { createClient } from "@supabase/supabase-js";
import { supabase } from "./supabase.js";

const ACCESS_COOKIE = "session";
const REFRESH_COOKIE = "refresh";
const REFRESH_COOKIE_MS = 7 * 24 * 60 * 60 * 1000;

export function createAuth(_secret, isProduction) {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

  if (!adminEmail) {
    throw new Error("Missing ADMIN_EMAIL environment variable.");
  }

  const cookieOptions = {
    httpOnly: true,
    sameSite: "strict",
    secure: isProduction,
    path: "/",
  };

  function isAdmin(user) {
    return user?.email?.trim().toLowerCase() === adminEmail;
  }

  function createAuthClient() {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY;

    if (!url || !key) {
      throw new Error("Missing Supabase authentication environment variables.");
    }

    return createClient(url, key, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }

  // Admin login
  async function signIn(email, password) {
    const client = createAuthClient();

    const result = await client.auth.signInWithPassword({
      email,
      password,
    });

    if (result.error) {
      return result;
    }

    // Only the configured portfolio owner can log in.
    if (!isAdmin(result.data.user)) {
      await client.auth.signOut();

      return {
        data: {
          user: null,
          session: null,
        },
        error: {
          message: "Invalid email or password.",
        },
      };
    }

    return result;
  }

  // Set secure browser cookies
  function setSession(res, session) {
    res.cookie(ACCESS_COOKIE, session.access_token, {
      ...cookieOptions,
      maxAge: session.expires_in * 1000,
    });

    res.cookie(REFRESH_COOKIE, session.refresh_token, {
      ...cookieOptions,
      maxAge: REFRESH_COOKIE_MS,
    });
  }

  // Clear browser cookies
  function clearSession(res) {
    res.clearCookie(ACCESS_COOKIE, cookieOptions);
    res.clearCookie(REFRESH_COOKIE, cookieOptions);
  }

  // Verify the current user
  async function readUser(req, res) {
    const accessToken = req.cookies?.[ACCESS_COOKIE];
    const refreshToken = req.cookies?.[REFRESH_COOKIE];

    if (!accessToken && !refreshToken) {
      return null;
    }

    // First, verify the access token.
    if (accessToken) {
      const { data, error } = await supabase.auth.getUser(accessToken);

      if (!error && data.user) {
        if (!isAdmin(data.user)) {
          clearSession(res);
          return null;
        }

        return {
          id: data.user.id,
          email: data.user.email,
        };
      }
    }

    // Refresh the session if the access token has expired.
    if (refreshToken) {
      const client = createAuthClient();

      const { data, error } = await client.auth.refreshSession({
        refresh_token: refreshToken,
      });

      if (!error && data.session && data.user) {
        if (!isAdmin(data.user)) {
          clearSession(res);
          return null;
        }

        setSession(res, data.session);

        return {
          id: data.user.id,
          email: data.user.email,
        };
      }
    }

    clearSession(res);
    return null;
  }

  // Revoke the current Supabase session and clear cookies.
  async function logout(req, res) {
    try {
      const refreshToken = req.cookies?.[REFRESH_COOKIE];

      if (refreshToken) {
        const client = createAuthClient();

        const { error } = await client.auth.refreshSession({
          refresh_token: refreshToken,
        });

        if (!error) {
          await client.auth.signOut({
            scope: "local",
          });
        }
      }
    } catch (error) {
      // Cookies are still cleared even if session revocation fails.
      console.error("Supabase logout error:", error.message);
    } finally {
      clearSession(res);
    }
  }

  return {
    signIn,
    setSession,
    clearSession,
    logout,

    // Optional authentication for public routes.
    async optionalAuth(req, res, next) {
      try {
        req.user = await readUser(req, res);
        next();
      } catch (error) {
        next(error);
      }
    },

    // Required authentication for admin routes.
    async requireAuth(req, res, next) {
      try {
        const user = await readUser(req, res);

        if (!user) {
          res.status(401).json({
            error: "Sign in to continue.",
          });
          return;
        }

        req.user = user;
        next();
      } catch (error) {
        next(error);
      }
    },
  };
}

// Supabase manages authentication tokens.
export function getJwtSecret() {
  return null;
}
