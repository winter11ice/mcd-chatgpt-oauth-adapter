const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { pool } = require("./db");
const express = require("express");

const app = express();
app.disable("x-powered-by");

app.set("trust proxy", 1);

app.use(express.json({ limit: "2kb" }));

if (
  !process.env.SESSION_SECRET ||
  process.env.SESSION_SECRET.length < 32
) {
  throw new Error("SESSION_SECRET must be at least 32 characters");
}

app.use(session({
  name: "__Host-mcd.sid",
  secret: process.env.SESSION_SECRET,
  store: new PgSession({
    pool,
    tableName: "user_sessions",
    createTableIfMissing: true
  }),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 60 * 60 * 1000
  }
}));


const PORT = process.env.PORT || 3000;

app.get("/healthz", (_req, res) => {
  res.json({
    status: "ok",
    service: "mcd-chatgpt-oauth-adapter",
    oauth: "not-ready",
    upstream: "not-contacted",
    orderCreation: "blocked"
  });
});

app.get("/", (_req, res) => {
  res.status(200).send(
    "McDonald's China MCP adapter setup is in progress."
  );
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server listening on port ${PORT}`);
});
