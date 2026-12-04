"use strict";

const crypto = require("crypto");

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length > 0 &&
    left.length === right.length &&
    crypto.timingSafeEqual(left, right);
}

function createLoginRouter() {
  const express = require("express");
  const router = express.Router();

  router.get("/login", (req, res) => {
    res.set("Cache-Control", "no-store");

    if (req.session.authenticated === true) {
      return res.redirect("/admin/test");
    }

    if (!req.session.csrfToken) {
      req.session.csrfToken = crypto.randomBytes(32).toString("base64url");
    }

    req.session.save((error) => {
      if (error) return res.status(500).send("Session error.");

      res.type("html").send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin Login</title></head>
<body>
  <h1>Admin Login</h1>
  <form method="post" action="/auth/login">
    <input type="hidden" name="csrf" value="${req.session.csrfToken}">
    <label>Password <input type="password" name="password" required autocomplete="current-password"></label>
    <button type="submit">Log in</button>
  </form>
</body>
</html>`);
    });
  });

  router.post(
    "/login",
    express.urlencoded({ extended: false, limit: "2kb" }),
    (req, res) => {
      res.set("Cache-Control", "no-store");

      const expectedCsrf = req.session.csrfToken || "";
      const suppliedCsrf = req.body.csrf || "";

      if (!safeEqual(expectedCsrf, suppliedCsrf)) {
        return res.status(403).send("Invalid session. Reload the login page.");
      }

      const expectedPassword = process.env.ADAPTER_OWNER_PASSWORD || "";
      const suppliedPassword = req.body.password || "";

      if (!safeEqual(expectedPassword, suppliedPassword)) {
        return res.status(401).send("Login failed.");
      }

      req.session.regenerate((error) => {
        if (error) return res.status(500).send("Session error.");

        req.session.authenticated = true;
        req.session.csrfToken = crypto.randomBytes(32).toString("base64url");

        req.session.save((saveError) => {
          if (saveError) return res.status(500).send("Session error.");
          res.redirect("/admin/test");
        });
      });
    }
  );

  router.post("/logout", (req, res) => {
    const expectedCsrf = req.session.csrfToken || "";
    const suppliedCsrf = req.body.csrf || "";

    if (!safeEqual(expectedCsrf, suppliedCsrf)) {
      return res.status(403).send("Invalid session.");
    }

    req.session.destroy(() => {
      res.clearCookie("__Host-mcd.sid", {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/"
      });
      res.redirect("/auth/login");
    });
  });

  return router;
}

function requireAuth(req, res, next) {
  if (req.session && req.session.authenticated === true) {
    return next();
  }
  return res.redirect("/auth/login");
}

module.exports = { createLoginRouter, requireAuth };
