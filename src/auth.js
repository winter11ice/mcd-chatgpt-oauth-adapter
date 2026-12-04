"use strict";

const crypto = require("crypto");

function createLoginRouter() {
  const express = require("express");
  const router = express.Router();

  router.get("/login", (req, res) => {
    res.set("Cache-Control", "no-store");

    if (req.session.authenticated === true) {
      return res.redirect("/admin/test");
    }

    res.type("html").send(`<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Adapter 登入</title>
</head>
<body style="font-family:sans-serif;max-width:480px;margin:40px auto;padding:16px">
<h2>Adapter 管理者登入</h2>
<form method="post" action="/auth/login">
<input type="hidden" name="csrf" value="${req.session.csrfToken || ""}">
<label>管理者密碼</label>
<input name="password" type="password" required
autocomplete="current-password"
style="box-sizing:border-box;width:100%;padding:12px;margin:12px 0">
<button type="submit" style="padding:12px 20px">登入</button>
</form>
</body>
</html>`);
  });

  router.post("/login", express.urlencoded({
    extended: false,
    limit: "2kb"
  }), (req, res) => {
    res.set("Cache-Control", "no-store");

    const suppliedCsrf =
      typeof req.body.csrf === "string" ? req.body.csrf : "";

    const expectedCsrf = req.session.csrfToken || "";

    if (
      !expectedCsrf ||
      suppliedCsrf.length !== expectedCsrf.length ||
      !crypto.timingSafeEqual(
        Buffer.from(suppliedCsrf),
        Buffer.from(expectedCsrf)
      )
    ) {
      return res.status(403).send("Invalid session. Reload the login page.");
    }

    const expected = process.env.ADAPTER_OWNER_PASSWORD || "";
    const supplied =
      typeof req.body.password === "string" ? req.body.password : "";

    const a = Buffer.from(expected);
    const b = Buffer.from(supplied);

    const valid =
      a.length > 0 &&
      a.length === b.length &&
      crypto.timingSafeEqual(a, b);

    if (!valid) {
      return res.status(401).send("Login failed.");
    }

    req.session.regenerate((error) => {
      if (error) {
        return res.status(500).send("Session error.");
      }

      req.session.authenticated = true;

      req.session.save((saveError) => {
        if (saveError) {
          return res.status(500).send("Session save failed.");
        }

        return res.redirect("/admin/test");
      });
    });
  });

  router.get("/logout", (req, res) => {
    req.session.destroy(() => {
      res.clearCookie("__Host-mcd.sid", {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/"
      });

      res.redirect("/login");
    });
  });

  return router;
}

module.exports = { createLoginRouter };
