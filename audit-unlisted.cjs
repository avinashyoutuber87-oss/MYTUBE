const db = require("better-sqlite3")("./mytube.db");

const rows = db.prepare(`
  SELECT
    id,
    title,
    visibility,
    status,
    CASE
      WHEN share_token IS NOT NULL THEN 'YES'
      ELSE 'NO'
    END AS has_token
  FROM videos
  WHERE visibility = 'unlisted'
`).all();

console.log(rows);
db.close();
