// server.js
const express = require("express");
const bodyParser = require("body-parser");
const sqlite3 = require("sqlite3").verbose();
const { customAlphabet } = require("nanoid");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || `localhost:${PORT}`;

// --- Middleware ---
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// --- Database setup ---
const db = new sqlite3.Database("./urls.db");

// Create tables if not exist
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS urls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      long_url TEXT NOT NULL,
      short_code TEXT UNIQUE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      click_count INTEGER DEFAULT 0
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS clicks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url_id INTEGER,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      ip TEXT,
      user_agent TEXT,
      referrer TEXT
    )
  `);
});

// --- Nanoid for generating short codes ---
const nanoid = customAlphabet(
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",
  6
);

// --- EJS View Engine ---
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(express.static(path.join(__dirname, "public")));

// --- Routes ---

// Home page → index.ejs
app.get("/", (req, res) => {
  db.all("SELECT * FROM urls ORDER BY id DESC LIMIT 10", [], (err, rows) => {
    if (err) return res.status(500).send("Database error");
    res.render("index", { urls: rows });
  });
});

// History page → history.ejs
app.get("/history", (req, res) => {
  db.all("SELECT * FROM urls ORDER BY id DESC", [], (err, rows) => {
    if (err) return res.status(500).send("Database error");
    res.render("history", { urls: rows });
  });
});

// Shorten URL (depuis le formulaire)
app.post("/shorten", (req, res) => {
  const { fullUrl, customAlias } = req.body;
  const url = fullUrl;

  if (!url || !/^https?:\/\//.test(url)) {
    return res.status(400).json({ error: "Invalid or missing URL" });
  }

  const shortCode = customAlias || nanoid();

  db.run(
    "INSERT INTO urls (long_url, short_code) VALUES (?, ?)",
    [url, shortCode],
    function (err) {
      if (err) {
        console.error(err);
        return res.status(400).json({ error: "Alias already exists" });
      }
      res.redirect("/"); // Retour à la page d’accueil après création
    }
  );
});

// Redirect short link → long URL
app.get("/:code", (req, res) => {
  const code = req.params.code;

  // Ignorer si c’est une route spécifique (ex: /history)
  if (code === "history" || code === "api" || code === "info") return res.status(404).send("Not found");

  db.get("SELECT * FROM urls WHERE short_code = ?", [code], (err, row) => {
    if (!row) return res.status(404).send("Short URL not found");

    // Increment click count
    db.run("UPDATE urls SET click_count = click_count + 1 WHERE id = ?", [row.id]);

    // Log click
    db.run(
      "INSERT INTO clicks (url_id, ip, user_agent, referrer) VALUES (?, ?, ?, ?)",
      [row.id, req.ip, req.headers["user-agent"], req.headers.referer || null]
    );

    // Redirect to original URL
    res.redirect(row.long_url);
  });
});

// API — Get URL info
app.get("/info/:code", (req, res) => {
  const code = req.params.code;
  db.get("SELECT * FROM urls WHERE short_code = ?", [code], (err, row) => {
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });
});

// ✅ API — Click stats for Chart.js
app.get("/api/clicks/:short", (req, res) => {
  const short = req.params.short;

  db.get("SELECT id FROM urls WHERE short_code = ?", [short], (err, urlRow) => {
    if (!urlRow) return res.json([]);

    db.all(
      `
      SELECT 
        DATE(timestamp) as day, 
        COUNT(*) as total 
      FROM clicks 
      WHERE url_id = ? 
      GROUP BY DATE(timestamp) 
      ORDER BY day ASC
      `,
      [urlRow.id],
      (err, rows) => {
        if (err) return res.status(500).json({ error: "Database error" });
        res.json(rows);
      }
    );
  });
});
// Supprimer tout l'historique
app.post("/clear-history", (req, res) => {
  db.run("DELETE FROM urls");
  db.run("DELETE FROM clicks");
  console.log("🗑️ All URLs cleared from database");
  res.redirect("/history");
});

// --- Start server ---
app.listen(PORT, () => {
  console.log(`🚀 URL Shortener running at http://${HOST}`);
});
