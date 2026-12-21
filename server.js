import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import Database from "better-sqlite3";
import cors from "cors";
import dotenv from "dotenv";
import multer from "multer";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import nodemailer from "nodemailer";

dotenv.config();

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET is missing in .env");
}

function createEmailDelivery(env = process.env) {
  const host = env.SMTP_HOST?.trim();
  const port = Number(env.SMTP_PORT || 587);
  const secure = env.SMTP_SECURE === "true";
  const username = env.SMTP_USER?.trim();
  const password = env.SMTP_PASS;
  const from = env.EMAIL_FROM?.trim();
  const appUrl = new URL(
    env.PUBLIC_APP_URL || env.FRONTEND_ORIGIN || "http://localhost:5173"
  );
  const credentialsAreValid = Boolean(username) === Boolean(password);
  const isConfigured = Boolean(
    host &&
    Number.isInteger(port) &&
    port > 0 &&
    port <= 65535 &&
    from &&
    credentialsAreValid &&
    (env.NODE_ENV !== "production" || appUrl.protocol === "https:")
  );
  const transport = isConfigured
    ? nodemailer.createTransport({
        host,
        port,
        secure,
        ...(username ? { auth: { user: username, pass: password } } : {})
      })
    : null;

  async function send(to, subject, text, html) {
    if (!transport) {
      throw new Error("Email delivery is not configured.");
    }

    await transport.sendMail({ from, to, subject, text, html });
  }

  return {
    isConfigured,
    sendVerification(to, token) {
      const verificationUrl = new URL(appUrl);
      verificationUrl.hash = `verify-email=${encodeURIComponent(token)}`;
      const link = verificationUrl.toString();
      return send(
        to,
        "Verify your MyTube email",
        `Complete your MyTube signup by verifying your email: ${link}\n\nIf you did not request this, ignore this message.`,
        `<p>Complete your MyTube signup by verifying your email:</p><p><a href="${link}">Verify email</a></p><p>If you did not request this, ignore this message.</p>`
      );
    },
    sendSignupNotice(to) {
      return send(
        to,
        "MyTube signup request",
        "A signup request was submitted for this email address. If you already have a MyTube account, sign in. If you did not make this request, you can ignore this message.",
        "<p>A signup request was submitted for this email address.</p><p>If you already have a MyTube account, sign in. If you did not make this request, you can ignore this message.</p>"
      );
    }
  };
}

const app = express();
const dataDir = process.env.MYTUBE_DATA_DIR || process.cwd();
fs.mkdirSync(dataDir, { recursive: true });
const dbPath = path.join(dataDir, "mytube.db");
const db = new Database(dbPath);
const emailDelivery = createEmailDelivery(process.env);
const dummyPasswordHashPromise = bcrypt.hash(crypto.randomUUID(), 12);

app.use(cors({
  origin: [
    process.env.FRONTEND_ORIGIN || "http://localhost:5173",
    "http://localhost",
    "https://localhost",
    "capacitor://localhost"
  ]
}));
app.use(express.json());

db.pragma("foreign_keys = ON");

const uploadDir = process.env.MYTUBE_UPLOAD_DIR || path.join(dataDir, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'creator',
    status TEXT NOT NULL DEFAULT 'active',
    email_verified INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    channel_name TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    category TEXT NOT NULL,
    filename TEXT NOT NULL,
    upload_type TEXT NOT NULL DEFAULT 'Regular Video',
    visibility TEXT DEFAULT 'private',
    status TEXT DEFAULT 'pending',
    rejection_reason TEXT,
    share_token TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`);

function addColumnIfMissing(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(existing => existing.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  }
}

addColumnIfMissing("users", "role", "role TEXT NOT NULL DEFAULT 'creator'");
addColumnIfMissing("users", "status", "status TEXT NOT NULL DEFAULT 'active'");
addColumnIfMissing("users", "email_verified", "email_verified INTEGER NOT NULL DEFAULT 1");
addColumnIfMissing("users", "username", "username TEXT");
addColumnIfMissing("users", "auth_version", "auth_version INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("channels", "description", "description TEXT NOT NULL DEFAULT ''");
addColumnIfMissing("channels", "profile_image_filename", "profile_image_filename TEXT");
addColumnIfMissing("channels", "banner_image_filename", "banner_image_filename TEXT");
addColumnIfMissing("channels", "social_links_json", "social_links_json TEXT NOT NULL DEFAULT '{}'");
addColumnIfMissing("videos", "upload_type", "upload_type TEXT NOT NULL DEFAULT 'Regular Video'");
addColumnIfMissing("videos", "visibility", "visibility TEXT NOT NULL DEFAULT 'private'");
addColumnIfMissing("videos", "status", "status TEXT NOT NULL DEFAULT 'pending'");
addColumnIfMissing("videos", "rejection_reason", "rejection_reason TEXT");
addColumnIfMissing("videos", "share_token", "share_token TEXT");
addColumnIfMissing("videos", "duration_seconds", "duration_seconds REAL");
addColumnIfMissing("videos", "thumbnail_filename", "thumbnail_filename TEXT");

db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS videos_share_token_unique
  ON videos (share_token)
  WHERE share_token IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique
  ON users(username COLLATE NOCASE)
  WHERE username IS NOT NULL;
  CREATE INDEX IF NOT EXISTS videos_public_feed
  ON videos (status, visibility, upload_type, created_at DESC);

  CREATE TABLE IF NOT EXISTS video_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL,
    viewer_id INTEGER,
    viewed_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
    FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS user_watch_history (
    user_id INTEGER NOT NULL,
    video_id INTEGER NOT NULL,
    last_watched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    watch_count INTEGER NOT NULL DEFAULT 1 CHECK (watch_count > 0),
    PRIMARY KEY (user_id, video_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS user_watch_history_recent
  ON user_watch_history(user_id, last_watched_at DESC);
  CREATE TABLE IF NOT EXISTS video_watch_sessions (
    session_id TEXT PRIMARY KEY,
    video_id INTEGER NOT NULL,
    viewer_id INTEGER,
    watched_seconds REAL NOT NULL DEFAULT 0 CHECK (watched_seconds >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
    FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS video_likes (
    video_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (video_id, user_id),
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS channel_subscriptions (
    channel_user_id INTEGER NOT NULL,
    subscriber_id INTEGER NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (channel_user_id, subscriber_id),
    FOREIGN KEY (channel_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (subscriber_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS video_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    parent_comment_id INTEGER,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_comment_id) REFERENCES video_comments(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS comment_likes (
    comment_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (comment_id, user_id),
    FOREIGN KEY (comment_id) REFERENCES video_comments(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_user_id INTEGER NOT NULL,
    actor_user_id INTEGER,
    type TEXT NOT NULL CHECK (
      type IN ('new_subscriber', 'new_comment', 'comment_reply', 'video_like', 'comment_like')
    ),
    video_id INTEGER,
    comment_id INTEGER,
    dedupe_key TEXT NOT NULL UNIQUE,
    is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
    FOREIGN KEY (comment_id) REFERENCES video_comments(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS account_preferences (
    user_id INTEGER PRIMARY KEY,
    theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light', 'system')),
    language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'hi')),
    account_visibility TEXT NOT NULL DEFAULT 'public'
      CHECK (account_visibility IN ('public', 'private')),
    notify_new_subscriber INTEGER NOT NULL DEFAULT 1
      CHECK (notify_new_subscriber IN (0, 1)),
    notify_new_comment INTEGER NOT NULL DEFAULT 1
      CHECK (notify_new_comment IN (0, 1)),
    notify_comment_reply INTEGER NOT NULL DEFAULT 1
      CHECK (notify_comment_reply IN (0, 1)),
    notify_video_like INTEGER NOT NULL DEFAULT 1
      CHECK (notify_video_like IN (0, 1)),
    notify_comment_like INTEGER NOT NULL DEFAULT 1
      CHECK (notify_comment_like IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS account_deletion_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'cancelled')),
    requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cancelled_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE UNIQUE INDEX IF NOT EXISTS account_one_pending_deletion
  ON account_deletion_requests(user_id) WHERE status = 'pending';
  CREATE TABLE IF NOT EXISTS channel_subscription_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_user_id INTEGER NOT NULL,
    subscriber_id INTEGER NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('subscribed', 'unsubscribed')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (channel_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (subscriber_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS monetization_requirements (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    minimum_subscribers INTEGER NOT NULL DEFAULT 500 CHECK (minimum_subscribers >= 500),
    watch_hours_target REAL NOT NULL DEFAULT 3000 CHECK (watch_hours_target > 0),
    shorts_views_target INTEGER NOT NULL DEFAULT 3000000 CHECK (shorts_views_target > 0),
    watch_hours_window_days INTEGER NOT NULL DEFAULT 365 CHECK (watch_hours_window_days BETWEEN 1 AND 3650),
    shorts_views_window_days INTEGER NOT NULL DEFAULT 90 CHECK (shorts_views_window_days BETWEEN 1 AND 3650),
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS monetization_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'approved', 'rejected')),
    creator_statement TEXT NOT NULL,
    original_content_confirmed INTEGER NOT NULL CHECK (original_content_confirmed IN (0, 1)),
    policy_compliance_confirmed INTEGER NOT NULL CHECK (policy_compliance_confirmed IN (0, 1)),
    metrics_snapshot_json TEXT NOT NULL,
    submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_by INTEGER,
    reviewed_at TEXT,
    rejection_reason TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS monetization_one_pending_application
  ON monetization_applications(user_id) WHERE status = 'pending';
  CREATE INDEX IF NOT EXISTS monetization_applications_review
  ON monetization_applications(status, submitted_at);
  CREATE TABLE IF NOT EXISTS monetization_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id INTEGER,
    actor_user_id INTEGER,
    action TEXT NOT NULL CHECK (
      action IN ('application_submitted', 'application_approved',
                 'application_rejected', 'requirements_updated')
    ),
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (application_id) REFERENCES monetization_applications(id) ON DELETE SET NULL,
    FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS monetization_audit_recent
  ON monetization_audit_logs(created_at DESC, id DESC);
  CREATE TABLE IF NOT EXISTS channel_membership_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creator_user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    monthly_price_cents INTEGER NOT NULL CHECK (monthly_price_cents BETWEEN 99 AND 99999),
    currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
    benefits_json TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (creator_user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS membership_plans_creator
  ON channel_membership_plans(creator_user_id, is_active, created_at);
  CREATE TABLE IF NOT EXISTS monetization_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creator_user_id INTEGER NOT NULL,
    payer_user_id INTEGER,
    transaction_type TEXT NOT NULL CHECK (transaction_type IN ('membership', 'support')),
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'verified', 'failed', 'refunded')),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
    provider TEXT,
    provider_transaction_id TEXT UNIQUE,
    idempotency_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    verified_at TEXT,
    FOREIGN KEY (creator_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (payer_user_id) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS monetization_transactions_creator_date
  ON monetization_transactions(creator_user_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS channel_memberships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creator_user_id INTEGER NOT NULL,
    member_user_id INTEGER NOT NULL,
    plan_id INTEGER NOT NULL,
    transaction_id INTEGER UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'active', 'cancelled', 'expired')),
    started_at TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (creator_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (member_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (plan_id) REFERENCES channel_membership_plans(id),
    FOREIGN KEY (transaction_id) REFERENCES monetization_transactions(id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS channel_memberships_one_active
  ON channel_memberships(creator_user_id, member_user_id) WHERE status = 'active';
  CREATE INDEX IF NOT EXISTS channel_memberships_creator
  ON channel_memberships(creator_user_id, status, created_at DESC);
  CREATE TABLE IF NOT EXISTS creator_support_settings (
    creator_user_id INTEGER PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    message TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (creator_user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS monetization_revenue_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creator_user_id INTEGER NOT NULL,
    video_id INTEGER,
    source TEXT NOT NULL,
    external_record_id TEXT NOT NULL UNIQUE,
    reporting_month TEXT NOT NULL CHECK (reporting_month GLOB '????-??'),
    revenue_cents INTEGER NOT NULL CHECK (revenue_cents >= 0),
    currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
    status TEXT NOT NULL DEFAULT 'verified' CHECK (status = 'verified'),
    imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (creator_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE SET NULL
  );
  CREATE TRIGGER IF NOT EXISTS monetization_transaction_verified_insert
  BEFORE INSERT ON monetization_transactions
  WHEN NEW.status = 'verified'
    AND (NEW.provider IS NULL OR NEW.provider_transaction_id IS NULL)
  BEGIN
    SELECT RAISE(ABORT, 'Verified transactions require a provider reference');
  END;
  CREATE TRIGGER IF NOT EXISTS monetization_transaction_verified_update
  BEFORE UPDATE OF status, provider, provider_transaction_id
  ON monetization_transactions
  WHEN NEW.status = 'verified'
    AND (NEW.provider IS NULL OR NEW.provider_transaction_id IS NULL)
  BEGIN
    SELECT RAISE(ABORT, 'Verified transactions require a provider reference');
  END;
  CREATE TRIGGER IF NOT EXISTS channel_membership_requires_verified_payment
  BEFORE INSERT ON channel_memberships
  WHEN NEW.status = 'active'
    AND NOT EXISTS (
      SELECT 1
      FROM monetization_transactions transactions
      JOIN channel_membership_plans plans
        ON plans.creator_user_id = transactions.creator_user_id
      WHERE transactions.id = NEW.transaction_id
        AND transactions.creator_user_id = NEW.creator_user_id
        AND transactions.transaction_type = 'membership'
        AND transactions.status = 'verified'
        AND plans.id = NEW.plan_id
    )
  BEGIN
    SELECT RAISE(ABORT, 'Active memberships require a verified payment');
  END;
  CREATE TRIGGER IF NOT EXISTS channel_membership_update_requires_verified_payment
  BEFORE UPDATE OF status, transaction_id, plan_id, creator_user_id
  ON channel_memberships
  WHEN NEW.status = 'active'
    AND NOT EXISTS (
      SELECT 1
      FROM monetization_transactions transactions
      JOIN channel_membership_plans plans
        ON plans.creator_user_id = transactions.creator_user_id
      WHERE transactions.id = NEW.transaction_id
        AND transactions.creator_user_id = NEW.creator_user_id
        AND transactions.transaction_type = 'membership'
        AND transactions.status = 'verified'
        AND plans.id = NEW.plan_id
    )
  BEGIN
    SELECT RAISE(ABORT, 'Active memberships require a verified payment');
  END;
  CREATE TRIGGER IF NOT EXISTS monetization_revenue_video_owner_insert
  BEFORE INSERT ON monetization_revenue_records
  WHEN NEW.video_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM videos
      WHERE id = NEW.video_id AND user_id = NEW.creator_user_id
    )
  BEGIN
    SELECT RAISE(ABORT, 'Revenue video must belong to the creator');
  END;
  CREATE TRIGGER IF NOT EXISTS monetization_revenue_video_owner_update
  BEFORE UPDATE OF video_id, creator_user_id ON monetization_revenue_records
  WHEN NEW.video_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM videos
      WHERE id = NEW.video_id AND user_id = NEW.creator_user_id
    )
  BEGIN
    SELECT RAISE(ABORT, 'Revenue video must belong to the creator');
  END;
  CREATE INDEX IF NOT EXISTS monetization_revenue_creator_month
  ON monetization_revenue_records(creator_user_id, reporting_month);
  CREATE INDEX IF NOT EXISTS video_watch_sessions_video
  ON video_watch_sessions(video_id, updated_at);
  CREATE INDEX IF NOT EXISTS channel_subscription_events_channel_time
  ON channel_subscription_events(channel_user_id, created_at);
  CREATE INDEX IF NOT EXISTS channel_subscription_events_backfill
  ON channel_subscription_events(
    channel_user_id, subscriber_id, action, created_at
  );
  CREATE INDEX IF NOT EXISTS video_views_video
  ON video_views(video_id);
  CREATE INDEX IF NOT EXISTS video_views_analytics
  ON video_views(viewed_at, video_id);
  CREATE INDEX IF NOT EXISTS video_views_viewer_recent
  ON video_views(video_id, viewer_id, viewed_at DESC);
  CREATE INDEX IF NOT EXISTS video_likes_video
  ON video_likes(video_id);
  CREATE INDEX IF NOT EXISTS video_likes_analytics
  ON video_likes(created_at, video_id);
  CREATE INDEX IF NOT EXISTS video_comments_video_created
  ON video_comments(video_id, created_at);
  CREATE INDEX IF NOT EXISTS video_comments_analytics
  ON video_comments(created_at, video_id);
  CREATE INDEX IF NOT EXISTS video_comments_parent
  ON video_comments(parent_comment_id);
  CREATE INDEX IF NOT EXISTS notifications_recipient_created
  ON notifications(recipient_user_id, created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS notifications_unread
  ON notifications(recipient_user_id, is_read);
  CREATE TABLE IF NOT EXISTS search_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    query TEXT NOT NULL,
    normalized_query TEXT NOT NULL,
    searched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, normalized_query),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS search_history_recent
  ON search_history(user_id, searched_at DESC, id DESC);
  CREATE TABLE IF NOT EXISTS email_verification_tokens (
    user_id INTEGER PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS email_verification_tokens_expiry
  ON email_verification_tokens(expires_at);
  CREATE INDEX IF NOT EXISTS videos_search_filters
  ON videos(status, visibility, upload_type, category, created_at DESC, user_id);
`);

db.prepare(`
  INSERT OR IGNORE INTO user_watch_history
    (user_id, video_id, last_watched_at, watch_count)
  SELECT viewer_id, video_id, MAX(viewed_at), COUNT(*)
  FROM video_views
  WHERE viewer_id IS NOT NULL
  GROUP BY viewer_id, video_id
`).run();

db.prepare(`
  INSERT OR IGNORE INTO monetization_requirements (id)
  VALUES (1)
`).run();

db.prepare(`
  INSERT INTO channel_subscription_events
    (channel_user_id, subscriber_id, action, created_at)
  SELECT subscriptions.channel_user_id, subscriptions.subscriber_id,
         'subscribed', COALESCE(subscriptions.created_at, CURRENT_TIMESTAMP)
  FROM channel_subscriptions subscriptions
  WHERE NOT EXISTS (
    SELECT 1
    FROM channel_subscription_events events
    WHERE events.channel_user_id = subscriptions.channel_user_id
      AND events.subscriber_id = subscriptions.subscriber_id
      AND events.action = 'subscribed'
      AND events.created_at = COALESCE(subscriptions.created_at, CURRENT_TIMESTAMP)
  )
`).run();

db.transaction(() => {
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS video_search_fts USING fts5(
      title, description, creator_name, channel_name, category,
      tokenize='trigram'
    );

    CREATE TRIGGER IF NOT EXISTS videos_search_insert
    AFTER INSERT ON videos
    BEGIN
      INSERT INTO video_search_fts
        (rowid, title, description, creator_name, channel_name, category)
      SELECT NEW.id, NEW.title, COALESCE(NEW.description, ''),
             u.name, COALESCE(c.channel_name, u.name), NEW.category
      FROM users u
      LEFT JOIN channels c ON c.user_id = u.id
      WHERE u.id = NEW.user_id;
    END;

    CREATE TRIGGER IF NOT EXISTS videos_search_update
    AFTER UPDATE ON videos
    BEGIN
      DELETE FROM video_search_fts WHERE rowid = OLD.id;
      INSERT INTO video_search_fts
        (rowid, title, description, creator_name, channel_name, category)
      SELECT NEW.id, NEW.title, COALESCE(NEW.description, ''),
             u.name, COALESCE(c.channel_name, u.name), NEW.category
      FROM users u
      LEFT JOIN channels c ON c.user_id = u.id
      WHERE u.id = NEW.user_id;
    END;

    CREATE TRIGGER IF NOT EXISTS videos_search_delete
    AFTER DELETE ON videos
    BEGIN
      DELETE FROM video_search_fts WHERE rowid = OLD.id;
    END;

    CREATE TRIGGER IF NOT EXISTS users_search_name_update
    AFTER UPDATE OF name ON users
    BEGIN
      DELETE FROM video_search_fts
      WHERE rowid IN (SELECT id FROM videos WHERE user_id = NEW.id);
      INSERT INTO video_search_fts
        (rowid, title, description, creator_name, channel_name, category)
      SELECT v.id, v.title, COALESCE(v.description, ''),
             NEW.name, COALESCE(c.channel_name, NEW.name), v.category
      FROM videos v
      LEFT JOIN channels c ON c.user_id = v.user_id
      WHERE v.user_id = NEW.id;
    END;

    CREATE TRIGGER IF NOT EXISTS channels_search_insert
    AFTER INSERT ON channels
    BEGIN
      DELETE FROM video_search_fts
      WHERE rowid IN (SELECT id FROM videos WHERE user_id = NEW.user_id);
      INSERT INTO video_search_fts
        (rowid, title, description, creator_name, channel_name, category)
      SELECT v.id, v.title, COALESCE(v.description, ''),
             u.name, NEW.channel_name, v.category
      FROM videos v
      JOIN users u ON u.id = v.user_id
      WHERE v.user_id = NEW.user_id;
    END;

    CREATE TRIGGER IF NOT EXISTS channels_search_update
    AFTER UPDATE OF channel_name ON channels
    BEGIN
      DELETE FROM video_search_fts
      WHERE rowid IN (SELECT id FROM videos WHERE user_id = NEW.user_id);
      INSERT INTO video_search_fts
        (rowid, title, description, creator_name, channel_name, category)
      SELECT v.id, v.title, COALESCE(v.description, ''),
             u.name, NEW.channel_name, v.category
      FROM videos v
      JOIN users u ON u.id = v.user_id
      WHERE v.user_id = NEW.user_id;
    END;

    CREATE TRIGGER IF NOT EXISTS channels_search_delete
    AFTER DELETE ON channels
    BEGIN
      DELETE FROM video_search_fts
      WHERE rowid IN (SELECT id FROM videos WHERE user_id = OLD.user_id);
      INSERT INTO video_search_fts
        (rowid, title, description, creator_name, channel_name, category)
      SELECT v.id, v.title, COALESCE(v.description, ''),
             u.name, u.name, v.category
      FROM videos v
      JOIN users u ON u.id = v.user_id
      WHERE v.user_id = OLD.user_id;
    END;

    INSERT INTO video_search_fts
      (rowid, title, description, creator_name, channel_name, category)
    SELECT v.id, v.title, COALESCE(v.description, ''),
           u.name, COALESCE(c.channel_name, u.name), v.category
    FROM videos v
    JOIN users u ON u.id = v.user_id
    LEFT JOIN channels c ON c.user_id = v.user_id
    WHERE NOT EXISTS (
      SELECT 1 FROM video_search_fts f WHERE f.rowid = v.id
    );
  `);
}).immediate();

function createNotification({
  recipientUserId,
  actorUserId,
  type,
  videoId = null,
  commentId = null,
  dedupeKey
}) {
  if (!recipientUserId || recipientUserId === actorUserId) return;
  const preferenceColumn = {
    new_subscriber: "notify_new_subscriber",
    new_comment: "notify_new_comment",
    comment_reply: "notify_comment_reply",
    video_like: "notify_video_like",
    comment_like: "notify_comment_like"
  }[type];
  if (preferenceColumn) {
    const preference = db.prepare(`
      SELECT ${preferenceColumn} AS enabled
      FROM account_preferences WHERE user_id = ?
    `).get(recipientUserId);
    if (preference && !preference.enabled) return;
  }
  db.prepare(`
    INSERT OR IGNORE INTO notifications
    (recipient_user_id, actor_user_id, type, video_id, comment_id, dedupe_key)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(recipientUserId, actorUserId, type, videoId, commentId, dedupeKey);
}

const unlistedVideosWithoutTokens = db.prepare(`
  SELECT id FROM videos
  WHERE visibility = 'unlisted' AND share_token IS NULL
`).all();
const addShareToken = db.prepare(
  "UPDATE videos SET share_token = ? WHERE id = ? AND share_token IS NULL"
);
const backfillShareTokens = db.transaction(() => {
  for (const video of unlistedVideosWithoutTokens) {
    addShareToken.run(crypto.randomUUID(), video.id);
  }
});
backfillShareTokens();

const allowedTypes = {
  "video/mp4": ".mp4",
  "video/x-m4v": ".mp4",
  "video/webm": ".webm",
  "video/ogg": ".ogv",
  "video/quicktime": ".mov"
};

const allowedCategories = new Set([
  "Technology",
  "Gaming",
  "Education",
  "Music",
  "Entertainment"
]);

const searchRateBuckets = new Map();
const searchRateWindowMs = 60 * 1000;
const searchRateMaxRequests = 90;
const watchTimeRateBuckets = new Map();
const authRateBuckets = new Map();
const authRateLimitSecret = crypto.randomBytes(32);
const anonymousViewDedupSecret = crypto.randomBytes(32);
const anonymousViewDedupBuckets = new Map();
const signupRateWindowMs = 60 * 60 * 1000;
const loginFailureWindowMs = 15 * 60 * 1000;
const viewDedupWindowMs = 30 * 60 * 1000;

function authRateKey(scope, identifier) {
  return crypto
    .createHmac("sha256", authRateLimitSecret)
    .update(`${scope}\u0000${identifier}`)
    .digest("hex");
}

function getAuthRateBucket(key, windowMs, now = Date.now()) {
  let bucket = authRateBuckets.get(key);
  if (!bucket || now - bucket.startedAt >= windowMs) {
    bucket = { startedAt: now, requests: 0, windowMs };
    authRateBuckets.set(key, bucket);
  }
  return bucket;
}

function pruneAuthRateBuckets(now = Date.now()) {
  if (authRateBuckets.size <= 2000) return;
  for (const [key, bucket] of authRateBuckets) {
    if (now - bucket.startedAt >= bucket.windowMs) {
      authRateBuckets.delete(key);
    }
  }
}

function applyAuthRateLimits(req, res, limits) {
  const now = Date.now();
  const checked = limits.map(({ key, maxRequests, windowMs, message }) => {
    const bucket = getAuthRateBucket(key, windowMs, now);
    return { key, bucket, maxRequests, windowMs, message };
  });
  const blocked = checked.find(
    ({ bucket, maxRequests }) => bucket.requests >= maxRequests
  );
  if (blocked) {
    const retrySeconds = Math.max(
      1,
      Math.ceil((blocked.windowMs - (now - blocked.bucket.startedAt)) / 1000)
    );
    res.set("Retry-After", String(retrySeconds));
    res.status(429).json({ message: blocked.message });
    return false;
  }

  for (const { bucket } of checked) {
    bucket.requests += 1;
  }
  pruneAuthRateBuckets(now);
  return true;
}

function getClientAddress(req) {
  return req.ip || req.socket.remoteAddress || "unknown";
}

function normalizeAuthEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function limitSignupAttempts(req, res, next) {
  const clientAddress = getClientAddress(req);
  const email = normalizeAuthEmail(req.body?.email);
  const allowed = applyAuthRateLimits(req, res, [
    {
      key: authRateKey("signup-email", email),
      maxRequests: 5,
      windowMs: signupRateWindowMs,
      message: "Too many signup attempts. Try again later."
    },
    {
      key: authRateKey("signup-ip", clientAddress),
      maxRequests: 100,
      windowMs: signupRateWindowMs,
      message: "Too many signup attempts. Try again later."
    }
  ]);
  if (allowed) next();
}

function loginFailureRateKey(req, email) {
  return authRateKey(
    "login-failure-email-ip",
    `${getClientAddress(req)}\u0000${normalizeAuthEmail(email)}`
  );
}

function limitLoginAddressAttempts(req, res, next) {
  const allowed = applyAuthRateLimits(req, res, [{
    key: authRateKey("login-ip", getClientAddress(req)),
    maxRequests: 120,
    windowMs: loginFailureWindowMs,
    message: "Too many login attempts. Try again later."
  }]);
  if (allowed) next();
}

function limitVideoViewRequests(req, res, next) {
  const allowed = applyAuthRateLimits(req, res, [{
    key: authRateKey("video-view-ip", getClientAddress(req)),
    maxRequests: 300,
    windowMs: 60 * 1000,
    message: "Too many view requests. Try again shortly."
  }]);
  if (allowed) next();
}

function isAuthFailureRateLimited(key) {
  return getAuthRateBucket(key, loginFailureWindowMs).requests >= 5;
}

function recordAuthFailure(key) {
  const bucket = getAuthRateBucket(key, loginFailureWindowMs);
  bucket.requests += 1;
  pruneAuthRateBuckets();
}

function clearAuthFailures(key) {
  authRateBuckets.delete(key);
}

function anonymousViewDedupKey(videoId, sessionId) {
  const digest = crypto
    .createHmac("sha256", anonymousViewDedupSecret)
    .update(sessionId)
    .digest("hex");
  return `${videoId}:${digest}`;
}

function pruneAnonymousViewDedupBuckets(now = Date.now()) {
  if (anonymousViewDedupBuckets.size <= 10000) return;
  for (const [key, viewedAt] of anonymousViewDedupBuckets) {
    if (now - viewedAt >= viewDedupWindowMs) {
      anonymousViewDedupBuckets.delete(key);
    }
  }
}

function limitWatchTimeRequests(req, res, next) {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || "unknown";
  let bucket = watchTimeRateBuckets.get(key);
  if (!bucket || now - bucket.startedAt >= searchRateWindowMs) {
    bucket = { startedAt: now, requests: 0 };
    watchTimeRateBuckets.set(key, bucket);
  }
  if (bucket.requests >= 120) {
    const retrySeconds = Math.ceil(
      (searchRateWindowMs - (now - bucket.startedAt)) / 1000
    );
    res.set("Retry-After", String(retrySeconds));
    return res.status(429).json({ message: "Too many watch-time requests." });
  }
  bucket.requests += 1;
  if (watchTimeRateBuckets.size > 2000) {
    for (const [address, entry] of watchTimeRateBuckets) {
      if (now - entry.startedAt >= searchRateWindowMs) {
        watchTimeRateBuckets.delete(address);
      }
    }
  }
  next();
}

function limitSearchRequests(req, res, next) {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || "unknown";
  let bucket = searchRateBuckets.get(key);
  if (!bucket || now - bucket.startedAt >= searchRateWindowMs) {
    bucket = { startedAt: now, requests: 0 };
    searchRateBuckets.set(key, bucket);
  }
  if (bucket.requests >= searchRateMaxRequests) {
    const retrySeconds = Math.ceil(
      (searchRateWindowMs - (now - bucket.startedAt)) / 1000
    );
    res.set("Retry-After", String(retrySeconds));
    return res.status(429).json({ message: "Too many search requests. Try again shortly." });
  }
  bucket.requests += 1;

  if (searchRateBuckets.size > 2000) {
    for (const [address, entry] of searchRateBuckets) {
      if (now - entry.startedAt >= searchRateWindowMs) {
        searchRateBuckets.delete(address);
      }
    }
  }
  next();
}

function normalizeSearchQuery(value, minimumLength = 1) {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFKC").trim();
  if (
    normalized.length < minimumLength ||
    normalized.length > 100 ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

function escapeLikeValue(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function buildSearchTerms(query) {
  const terms = query.split(/\s+/).filter(Boolean);
  const indexedTerms = terms.filter(term => Array.from(term).length >= 3);
  const shortTerms = terms.filter(term => Array.from(term).length < 3);
  return {
    ftsExpression: indexedTerms.length
      ? indexedTerms.map(term => `"${term.replace(/"/g, '""')}"`).join(" AND ")
      : null,
    shortTerms
  };
}

function validateSearchOptions(input = {}) {
  const type = input.type || "all";
  const sort = input.sort || "relevance";
  const category = input.category || "all";
  const date = input.date || "any";
  const duration = input.duration || "any";
  const page = input.page === undefined ? 1 : Number(input.page);
  const pageSize = input.pageSize === undefined ? 20 : Number(input.pageSize);
  const channelId = input.channelId === undefined || input.channelId === null
    ? null
    : Number(input.channelId);

  if (!["all", "videos", "shorts", "channels"].includes(type)) return null;
  if (!["relevance", "latest", "views", "likes"].includes(sort)) return null;
  if (category !== "all" && !allowedCategories.has(category)) return null;
  if (!["any", "today", "week", "month", "year"].includes(date)) return null;
  if (!["any", "short", "medium", "long"].includes(duration)) return null;
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) return null;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 24) return null;
  if (channelId !== null && (!Number.isSafeInteger(channelId) || channelId < 1)) return null;

  return { type, sort, category, date, duration, page, pageSize, channelId };
}

function buildSearchWhere(query, options, includeType = true) {
  const { ftsExpression, shortTerms } = buildSearchTerms(query);
  const clauses = ["v.visibility = 'public'", "v.status = 'approved'"];
  const params = [];
  if (ftsExpression) {
    clauses.push(`(
      video_search_fts.rowid IN (
        SELECT rowid FROM video_search_fts WHERE video_search_fts MATCH ?
      ) OR
      COALESCE(u.username, '') LIKE ? ESCAPE '\\'
    )`);
    params.push(ftsExpression, `%${escapeLikeValue(query)}%`);
  }
  for (const term of shortTerms) {
    const pattern = `%${escapeLikeValue(term)}%`;
    clauses.push(`(
      v.title LIKE ? ESCAPE '\\' OR
      v.description LIKE ? ESCAPE '\\' OR
      u.name LIKE ? ESCAPE '\\' OR
      COALESCE(u.username, '') LIKE ? ESCAPE '\\' OR
      COALESCE(c.channel_name, u.name) LIKE ? ESCAPE '\\' OR
      v.category LIKE ? ESCAPE '\\'
    )`);
    params.push(pattern, pattern, pattern, pattern, pattern, pattern);
  }
  if (options.channelId !== null) {
    clauses.push("v.user_id = ?");
    params.push(options.channelId);
  }
  if (options.category !== "all") {
    clauses.push("v.category = ?");
    params.push(options.category);
  }
  if (options.date !== "any") {
    const dateClauses = {
      today: "datetime(v.created_at) >= datetime('now', 'start of day')",
      week: "datetime(v.created_at) >= datetime('now', '-7 days')",
      month: "datetime(v.created_at) >= datetime('now', '-1 month')",
      year: "datetime(v.created_at) >= datetime('now', '-1 year')"
    };
    clauses.push(dateClauses[options.date]);
  }
  if (options.duration === "short") {
    clauses.push("v.duration_seconds IS NOT NULL AND v.duration_seconds < 240");
  } else if (options.duration === "medium") {
    clauses.push("v.duration_seconds >= 240 AND v.duration_seconds <= 1200");
  } else if (options.duration === "long") {
    clauses.push("v.duration_seconds > 1200");
  }
  if (includeType && options.type === "videos") {
    clauses.push("v.upload_type = 'Regular Video'");
  } else if (includeType && options.type === "shorts") {
    clauses.push("v.upload_type = 'Short Video'");
  }
  return {
    where: clauses.join(" AND "),
    params,
    ftsJoin: ftsExpression
      ? "JOIN video_search_fts ON video_search_fts.rowid = v.id"
      : ""
  };
}

function getSearchRelevanceOrder(query) {
  const pattern = `%${escapeLikeValue(query)}%`;
  return {
    sql: `CASE
      WHEN lower(v.title) = lower(?) THEN 0
      WHEN v.title LIKE ? ESCAPE '\\' THEN 1
      WHEN u.name LIKE ? ESCAPE '\\'
        OR COALESCE(u.username, '') LIKE ? ESCAPE '\\'
        OR COALESCE(c.channel_name, u.name) LIKE ? ESCAPE '\\' THEN 2
      ELSE 3
    END, v.created_at DESC, v.id DESC`,
    params: [query, pattern, pattern, pattern, pattern]
  };
}

function executeSearch(query, options) {
  const canSearchVideos = options.type !== "channels";
  const canSearchChannels = options.type === "all" || options.type === "channels";
  let videos = [];
  let channels = [];
  let totalVideos = 0;
  let totalChannels = 0;

  if (canSearchVideos) {
    const built = buildSearchWhere(query, options);
    const from = `
      FROM videos v
      ${built.ftsJoin}
      JOIN users u ON u.id = v.user_id
      LEFT JOIN channels c ON c.user_id = v.user_id
      WHERE ${built.where}
    `;
    totalVideos = db.prepare(`SELECT COUNT(*) AS count ${from}`)
      .get(...built.params).count;

    let orderSql;
    let orderParams = [];
    if (options.sort === "latest") {
      orderSql = "v.created_at DESC, v.id DESC";
    } else if (options.sort === "views") {
      orderSql = "views DESC, v.created_at DESC, v.id DESC";
    } else if (options.sort === "likes") {
      orderSql = "likes DESC, v.created_at DESC, v.id DESC";
    } else {
      const relevance = getSearchRelevanceOrder(query);
      orderSql = relevance.sql;
      orderParams = relevance.params;
    }
    videos = db.prepare(`
      SELECT v.id, v.user_id, v.title, v.description, v.category,
             v.upload_type, v.duration_seconds, v.thumbnail_filename, v.created_at,
             u.name AS creator_name,
             COALESCE(c.channel_name, u.name) AS channel_name,
             (SELECT COUNT(*) FROM video_views WHERE video_id = v.id) AS views,
             (SELECT COUNT(*) FROM video_likes WHERE video_id = v.id) AS likes
      ${from}
      ORDER BY ${orderSql}
      LIMIT ? OFFSET ?
    `).all(
      ...built.params,
      ...orderParams,
      options.pageSize,
      (options.page - 1) * options.pageSize
    );
  }

  if (canSearchChannels) {
    const built = buildSearchWhere(query, options, false);
    const channelWhere = `${built.where} AND COALESCE((
      SELECT account_visibility FROM account_preferences
      WHERE user_id = u.id
    ), 'public') = 'public'`;
    const from = `
      FROM videos v
      ${built.ftsJoin}
      JOIN users u ON u.id = v.user_id
      LEFT JOIN channels c ON c.user_id = v.user_id
      WHERE ${channelWhere}
    `;
    const grouped = `SELECT v.user_id ${from} GROUP BY v.user_id`;
    totalChannels = db.prepare(
      `SELECT COUNT(*) AS count FROM (${grouped}) matched_channels`
    ).get(...built.params).count;

    let orderSql;
    let orderParams = [];
    if (options.sort === "latest") {
      orderSql = "latest_upload DESC, u.id DESC";
    } else if (options.sort === "views") {
      orderSql = "views DESC, u.id DESC";
    } else if (options.sort === "likes") {
      orderSql = "likes DESC, u.id DESC";
    } else {
      const pattern = `%${escapeLikeValue(query)}%`;
      orderSql = `CASE
        WHEN lower(u.name) = lower(?) THEN 0
        WHEN u.name LIKE ? ESCAPE '\\'
          OR COALESCE(u.username, '') LIKE ? ESCAPE '\\'
          OR COALESCE(c.channel_name, u.name) LIKE ? ESCAPE '\\' THEN 1
        ELSE 2
      END, latest_upload DESC, u.id DESC`;
      orderParams = [query, pattern, pattern, pattern];
    }
    channels = db.prepare(`
      WITH matched_videos AS (
        SELECT v.user_id, v.id, v.created_at,
               (SELECT COUNT(*) FROM video_views WHERE video_id = v.id) AS video_views,
               (SELECT COUNT(*) FROM video_likes WHERE video_id = v.id) AS video_likes
        ${from}
      )
      SELECT u.id AS user_id, COALESCE(u.username, u.name) AS username,
             COALESCE(c.channel_name, u.name) AS channel_name,
             (SELECT COUNT(*) FROM channel_subscriptions
               WHERE channel_user_id = u.id) AS subscribers,
             COUNT(mv.id) AS video_count,
             SUM(mv.video_views) AS views,
             SUM(mv.video_likes) AS likes,
             MAX(mv.created_at) AS latest_upload
      FROM matched_videos mv
      JOIN users u ON u.id = mv.user_id
      LEFT JOIN channels c ON c.user_id = u.id
      GROUP BY u.id
      ORDER BY ${orderSql}
      LIMIT ? OFFSET ?
    `).all(
      ...built.params,
      ...orderParams,
      options.pageSize,
      (options.page - 1) * options.pageSize
    );
  }

  return {
    videos,
    channels,
    totalVideos,
    totalChannels,
    page: options.page,
    pageSize: options.pageSize,
    totalPages: Math.max(
      Math.ceil(totalVideos / options.pageSize),
      Math.ceil(totalChannels / options.pageSize)
    )
  };
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const extension = allowedTypes[file.mimetype];
    cb(null, crypto.randomUUID() + extension);
  }
});

const videoUpload = multer({
  storage,
  limits: {
    fileSize: 100 * 1024 * 1024,
    files: 1
  },
  fileFilter: (req, file, cb) => {
    if (!allowedTypes[file.mimetype]) {
      return cb(new Error("Only MP4, WebM and MOV videos are allowed."));
    }
    cb(null, true);
  }
});

const thumbnailUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 2 * 1024 * 1024,
    files: 1,
    fields: 0
  },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG and WebP thumbnails are allowed."));
    }
    cb(null, true);
  }
}).single("thumbnail");

const channelImageLimits = {
  profile: 5 * 1024 * 1024,
  banner: 10 * 1024 * 1024
};
const channelImageUploadParsers = Object.fromEntries(
  Object.entries(channelImageLimits).map(([kind, fileSize]) => [
    kind,
    multer({
      storage: multer.memoryStorage(),
      limits: { fileSize, files: 1, fields: 0 }
    }).single("image")
  ])
);
const channelAssetDir = path.join(uploadDir, "channel-assets");
const channelImageColumns = {
  profile: "profile_image_filename",
  banner: "banner_image_filename"
};
const channelImageTypes = {
  "image/png": { extension: "png", format: "png" },
  "image/jpeg": { extension: "jpg", format: "jpeg" },
  "image/webp": { extension: "webp", format: "webp" }
};
const socialLinkKeys = new Set([
  "website",
  "youtube",
  "instagram",
  "tiktok",
  "x",
  "facebook"
]);

function parseChannelImage(kind, req, res, next) {
  channelImageUploadParsers[kind](req, res, (error) => {
    if (!error) return next();
    if (error.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        message: `Image must be ${kind === "banner" ? "10" : "5"} MB or smaller.`
      });
    }
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ message: "Invalid image upload." });
    }
    next(error);
  });
}

function detectChannelImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 30) return null;

  const isPng =
    buffer.length >= 33 &&
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    buffer.readUInt32BE(8) === 13 &&
    buffer.toString("ascii", 12, 16) === "IHDR" &&
    buffer.readUInt32BE(16) > 0 &&
    buffer.readUInt32BE(20) > 0;
  if (isPng) return "png";

  const isJpeg =
    buffer.length >= 4 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[buffer.length - 2] === 0xff &&
    buffer[buffer.length - 1] === 0xd9;
  if (isJpeg) return "jpeg";

  const isWebp =
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.readUInt32LE(4) === buffer.length - 8 &&
    buffer.toString("ascii", 8, 12) === "WEBP";
  if (isWebp) return "webp";

  return null;
}

function getChannelImageDimensions(buffer, format) {
  if (format === "png") {
    return {
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20)
    };
  }

  if (format === "jpeg") {
    const startOfFrameMarkers = new Set([
      0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
      0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf
    ]);
    let offset = 2;
    while (offset + 3 < buffer.length) {
      if (buffer[offset] !== 0xff) return null;
      while (buffer[offset] === 0xff) offset += 1;
      const marker = buffer[offset];
      offset += 1;
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > buffer.length) return null;
      const segmentLength = buffer.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buffer.length) return null;
      if (startOfFrameMarkers.has(marker)) {
        if (segmentLength < 7) return null;
        return {
          height: buffer.readUInt16BE(offset + 3),
          width: buffer.readUInt16BE(offset + 5)
        };
      }
      offset += segmentLength;
    }
    return null;
  }

  if (format === "webp") {
    const chunkType = buffer.toString("ascii", 12, 16);
    const chunkLength = buffer.readUInt32LE(16);
    if (20 + chunkLength > buffer.length) return null;
    if (chunkType === "VP8X" && chunkLength >= 10) {
      return {
        width: 1 + buffer.readUIntLE(24, 3),
        height: 1 + buffer.readUIntLE(27, 3)
      };
    }
    if (chunkType === "VP8L" && chunkLength >= 5 && buffer[20] === 0x2f) {
      return {
        width: 1 + (((buffer[22] & 0x3f) << 8) | buffer[21]),
        height: 1 + (((buffer[24] & 0x0f) << 10) |
          (buffer[23] << 2) |
          ((buffer[22] & 0xc0) >> 6))
      };
    }
    if (
      chunkType === "VP8 " &&
      chunkLength >= 10 &&
      buffer[23] === 0x9d &&
      buffer[24] === 0x01 &&
      buffer[25] === 0x2a
    ) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff
      };
    }
  }

  return null;
}

function isValidChannelImageSize(buffer, format, kind) {
  const dimensions = getChannelImageDimensions(buffer, format);
  if (!dimensions || dimensions.width < 1 || dimensions.height < 1) return false;
  const maxWidth = kind === "banner" ? 6000 : 3000;
  const maxHeight = kind === "banner" ? 2000 : 3000;
  return dimensions.width <= maxWidth &&
    dimensions.height <= maxHeight &&
    dimensions.width * dimensions.height <= 12_000_000;
}

function validateSocialLinks(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  if (Object.keys(value).some((key) => !socialLinkKeys.has(key))) return null;

  const links = {};
  for (const [key, rawUrl] of Object.entries(value)) {
    if (typeof rawUrl !== "string" || rawUrl.length > 500) return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) continue;

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    links[key] = parsed.toString();
  }
  return links;
}

function getChannelProfile(userId, viewerId = null) {
  const row = db.prepare(`
    SELECT u.id AS user_id, COALESCE(u.username, u.name) AS username,
           u.created_at AS user_created_at,
           c.channel_name, c.description, c.profile_image_filename,
           c.banner_image_filename, c.social_links_json, c.created_at AS channel_created_at,
           COALESCE((
             SELECT account_visibility FROM account_preferences
             WHERE user_id = u.id
           ), 'public') AS account_visibility
    FROM users u
    LEFT JOIN channels c ON c.user_id = u.id
    WHERE u.id = ?
  `).get(userId);
  if (!row) return null;
  if (row.account_visibility === "private" && viewerId !== row.user_id) return null;

  const subscribers = db.prepare(`
    SELECT COUNT(*) AS count
    FROM channel_subscriptions
    WHERE channel_user_id = ?
  `).get(userId).count;
  const isSubscribed = viewerId && viewerId !== userId
    ? Boolean(db.prepare(`
        SELECT 1 FROM channel_subscriptions
        WHERE subscriber_id = ? AND channel_user_id = ?
      `).get(viewerId, userId))
    : false;

  return {
    userId: row.user_id,
    username: row.username,
    channelName: row.channel_name || `${row.username}'s Channel`,
    description: row.description || "",
    profileImageUrl: row.profile_image_filename
      ? `/api/channels/${row.user_id}/images/profile?v=${encodeURIComponent(row.profile_image_filename)}`
      : null,
    bannerImageUrl: row.banner_image_filename
      ? `/api/channels/${row.user_id}/images/banner?v=${encodeURIComponent(row.banner_image_filename)}`
      : null,
    socialLinks: JSON.parse(row.social_links_json || "{}"),
    createdAt: row.channel_created_at || row.user_created_at,
    subscribers,
    isSubscribed,
    isOwner: viewerId === row.user_id
  };
}

function authenticate(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  if (!token) {
    return res.status(401).json({ message: "Please login first." });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = db.prepare(
      "SELECT id, role, status, auth_version, email_verified FROM users WHERE id = ?"
    ).get(decoded.userId);

    if (!user) {
      return res.status(401).json({ message: "User not found." });
    }
    if (user.status !== "active") {
      return res.status(403).json({ message: "This account is suspended." });
    }
    if (!user.email_verified) {
      return res.status(401).json({ message: "Please verify your email first." });
    }
    if (Number(decoded.authVersion || 0) !== Number(user.auth_version || 0)) {
      return res.status(401).json({ message: "Session expired. Please login again." });
    }

    req.userId = user.id;
    req.userRole = user.role;
    next();
  } catch {
    return res.status(401).json({
      message: "Session expired. Please login again."
    });
  }
}

function authenticateOptional(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  if (!token) {
    req.userId = null;
    req.userRole = null;
    return next();
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = db.prepare(
      "SELECT id, role, status, auth_version, email_verified FROM users WHERE id = ?"
    ).get(decoded.userId);

    if (!user) {
      return res.status(401).json({ message: "User not found." });
    }
    if (user.status !== "active") {
      return res.status(403).json({ message: "This account is suspended." });
    }
    if (!user.email_verified) {
      return res.status(401).json({ message: "Please verify your email first." });
    }
    if (Number(decoded.authVersion || 0) !== Number(user.auth_version || 0)) {
      return res.status(401).json({ message: "Session expired. Please login again." });
    }

    req.userId = user.id;
    req.userRole = user.role;
    next();
  } catch {
    return res.status(401).json({
      message: "Session expired. Please login again."
    });
  }
}

function requireAdmin(req, res, next) {
  if (req.userRole !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  next();
}

app.get("/api/health", (req, res) => {
  res.json({ status: "MyTube Backend is running!" });
});

app.post(
  "/api/search",
  limitSearchRequests,
  authenticateOptional,
  (req, res) => {
    const query = normalizeSearchQuery(req.body && req.body.query);
    const options = validateSearchOptions(req.body || {});
    if (!query || !options) {
      return res.status(400).json({
        message: "A valid search query and supported filters are required."
      });
    }

    if (req.userId) {
      const normalizedQuery = query.toLowerCase();
      db.prepare(`
        INSERT INTO search_history (user_id, query, normalized_query, searched_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id, normalized_query) DO UPDATE SET
          query = excluded.query,
          searched_at = CURRENT_TIMESTAMP
      `).run(req.userId, query, normalizedQuery);
    }

    res.json(executeSearch(query, options));
  }
);

app.get(
  "/api/search/suggestions",
  limitSearchRequests,
  authenticateOptional,
  (req, res) => {
    const query = normalizeSearchQuery(req.query.q, 2);
    if (!query) {
      return res.status(400).json({ message: "Enter at least 2 characters." });
    }

    const options = { ...validateSearchOptions({ type: "all", pageSize: 5 }) };
    const results = executeSearch(query, options);
    res.json({
      videos: results.videos.slice(0, 5),
      channels: results.channels.slice(0, 5)
    });
  }
);

app.get("/api/search/history", limitSearchRequests, authenticate, (req, res) => {
  const history = db.prepare(`
    SELECT id, query, searched_at AS searchedAt
    FROM search_history
    WHERE user_id = ?
    ORDER BY searched_at DESC, id DESC
    LIMIT 15
  `).all(req.userId);
  res.json(history);
});

app.delete("/api/search/history/:id", limitSearchRequests, authenticate, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: "Invalid history entry." });
  }
  const result = db.prepare(
    "DELETE FROM search_history WHERE id = ? AND user_id = ?"
  ).run(id, req.userId);
  if (!result.changes) {
    return res.status(404).json({ message: "Search history entry not found." });
  }
  res.json({ message: "Search history entry deleted." });
});

app.delete("/api/search/history", limitSearchRequests, authenticate, (req, res) => {
  db.prepare("DELETE FROM search_history WHERE user_id = ?").run(req.userId);
  res.json({ message: "Search history cleared." });
});

function normalizeUsername(value) {
  if (typeof value !== "string") return null;
  const username = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._]{2,23}$/.test(username) ? username : null;
}

function generateUniqueUsername(displayName) {
  const base = displayName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, ".")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(0, 20) || "creator";
  let username = base.length >= 3 ? base : "creator";
  let suffix = 2;
  while (db.prepare("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").get(username)) {
    const tail = `_${suffix}`;
    username = `${base.slice(0, 24 - tail.length)}${tail}`;
    suffix += 1;
  }
  return username;
}

function hashEmailVerificationToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

// SIGNUP
app.post("/api/signup", limitSignupAttempts, async (req, res, next) => {
  try {
    const { name, email, password } = req.body || {};

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      name.trim().length < 2 ||
      name.trim().length > 50 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      password.length < 10 ||
      password.length > 128
    ) {
      return res.status(400).json({
        message: "Valid name, email and password required."
      });
    }

    if (!emailDelivery.isConfigured) {
      return res.status(503).json({
        message: "Email verification is temporarily unavailable. Try again later."
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(password, 12);
    let account = db.prepare(`
      SELECT id, name, email_verified
      FROM users
      WHERE email = ?
    `).get(cleanEmail);

    if (!account) {
      try {
        const result = db.prepare(`
          INSERT INTO users (name, email, password_hash, email_verified)
          VALUES (?, ?, ?, 0)
        `).run(name.trim(), cleanEmail, passwordHash);
        account = {
          id: Number(result.lastInsertRowid),
          name: name.trim(),
          email_verified: 0
        };
      } catch (error) {
        if (error.code !== "SQLITE_CONSTRAINT_UNIQUE") throw error;
        account = db.prepare(`
          SELECT id, name, email_verified
          FROM users
          WHERE email = ?
        `).get(cleanEmail);
        if (!account) throw error;
      }
    }

    let verificationToken = null;
    if (!account.email_verified) {
      verificationToken = crypto.randomBytes(32).toString("hex");
      db.transaction(() => {
        db.prepare(
          "DELETE FROM email_verification_tokens WHERE user_id = ?"
        ).run(account.id);
        db.prepare(`
          INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
          VALUES (?, ?, ?)
        `).run(
          account.id,
          hashEmailVerificationToken(verificationToken),
          Date.now() + 60 * 60 * 1000
        );
      }).immediate();
    }

    try {
      if (verificationToken) {
        await emailDelivery.sendVerification(cleanEmail, verificationToken);
      } else {
        await emailDelivery.sendSignupNotice(cleanEmail);
      }
    } catch (deliveryError) {
      console.error("Signup email delivery failed.", deliveryError);
      return res.status(503).json({
        message: "Email verification is temporarily unavailable. Try again later."
      });
    }

    res.status(202).json({
      message: "If an account can be created with this address, check your email for next steps."
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/verify-email", (req, res) => {
  const verificationToken = req.body?.token;
  if (
    typeof verificationToken !== "string" ||
    !/^[a-f0-9]{64}$/i.test(verificationToken)
  ) {
    return res.status(400).json({ message: "Verification link is invalid or expired." });
  }

  const user = db.transaction(() => {
    const pending = db.prepare(`
      SELECT u.id, u.name, u.email, u.role, u.status, u.auth_version
      FROM email_verification_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.expires_at > ?
        AND u.email_verified = 0 AND u.status = 'active'
    `).get(hashEmailVerificationToken(verificationToken), Date.now());
    if (!pending) return null;

    const username = generateUniqueUsername(pending.name);
    db.prepare(`
      UPDATE users
      SET email_verified = 1, username = ?
      WHERE id = ? AND email_verified = 0
    `).run(username, pending.id);
    db.prepare(`
      INSERT INTO channels (user_id, channel_name)
      VALUES (?, ?)
    `).run(pending.id, pending.name.trim() + "'s Channel");
    db.prepare(
      "DELETE FROM email_verification_tokens WHERE user_id = ?"
    ).run(pending.id);

    return { ...pending, username };
  }).immediate();

  if (!user) {
    return res.status(400).json({ message: "Verification link is invalid or expired." });
  }

  const sessionToken = jwt.sign(
    { userId: user.id, authVersion: Number(user.auth_version || 0) },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );
  res.json({
    message: "Email verified successfully.",
    token: sessionToken,
    user: {
      id: user.id,
      name: user.name,
      username: user.username,
      email: user.email,
      role: user.role,
      status: user.status
    },
    channel: { name: user.name.trim() + "'s Channel" }
  });
});

// LOGIN
app.post("/api/login", limitLoginAddressAttempts, async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      email.length > 254 ||
      password.length > 128
    ) {
      return res.status(400).json({
        message: "Valid email and password required."
      });
    }

    const failureKey = loginFailureRateKey(req, email);
    if (isAuthFailureRateLimited(failureKey)) {
      const bucket = getAuthRateBucket(failureKey, loginFailureWindowMs);
      const retrySeconds = Math.max(
        1,
        Math.ceil((loginFailureWindowMs - (Date.now() - bucket.startedAt)) / 1000)
      );
      res.set("Retry-After", String(retrySeconds));
      return res.status(429).json({
        message: "Too many login attempts. Try again later."
      });
    }

    const user = db.prepare(
      "SELECT * FROM users WHERE email = ?"
    ).get(normalizeAuthEmail(email));
    const passwordHash = user?.password_hash || await dummyPasswordHashPromise;
    const passwordMatches = await bcrypt.compare(password, passwordHash);

    if (
      !user ||
      !passwordMatches ||
      user.status !== "active" ||
      !user.email_verified
    ) {
      recordAuthFailure(failureKey);
      return res.status(401).json({
        message: "Email or password is incorrect."
      });
    }
    clearAuthFailures(failureKey);

    const channel = db.prepare(
      "SELECT channel_name FROM channels WHERE user_id = ?"
    ).get(user.id);

    const token = jwt.sign(
      { userId: user.id, authVersion: Number(user.auth_version || 0) },
      process.env.JWT_SECRET,
      { expiresIn: "1h" }
    );

    res.json({
      message: "Login successful!",
      token,
      user: {
        id: user.id,
        name: user.name,
        username: user.username || null,
        email: user.email,
        role: user.role,
        status: user.status
      },
      channel
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error." });
  }
});

const notificationPreferenceColumns = {
  newSubscriber: "notify_new_subscriber",
  newComment: "notify_new_comment",
  commentReply: "notify_comment_reply",
  videoLike: "notify_video_like",
  commentLike: "notify_comment_like"
};

function getAccountProfile(userId) {
  return db.prepare(`
    SELECT id, name, username, email, role, status, created_at AS createdAt
    FROM users WHERE id = ?
  `).get(userId);
}

function getAccountPreferences(userId) {
  db.prepare("INSERT OR IGNORE INTO account_preferences (user_id) VALUES (?)")
    .run(userId);
  const row = db.prepare(`
    SELECT theme, language, account_visibility AS accountVisibility,
           notify_new_subscriber AS newSubscriber,
           notify_new_comment AS newComment,
           notify_comment_reply AS commentReply,
           notify_video_like AS videoLike,
           notify_comment_like AS commentLike,
           updated_at AS updatedAt
    FROM account_preferences WHERE user_id = ?
  `).get(userId);
  return {
    theme: row.theme,
    language: row.language,
    accountVisibility: row.accountVisibility,
    notifications: {
      newSubscriber: Boolean(row.newSubscriber),
      newComment: Boolean(row.newComment),
      commentReply: Boolean(row.commentReply),
      videoLike: Boolean(row.videoLike),
      commentLike: Boolean(row.commentLike)
    },
    updatedAt: row.updatedAt
  };
}

app.get("/api/account/settings", authenticate, (req, res) => {
  const deletionRequest = db.prepare(`
    SELECT id, status, requested_at AS requestedAt, cancelled_at AS cancelledAt
    FROM account_deletion_requests
    WHERE user_id = ?
    ORDER BY requested_at DESC, id DESC
    LIMIT 1
  `).get(req.userId) || null;
  res.json({
    profile: getAccountProfile(req.userId),
    preferences: getAccountPreferences(req.userId),
    deletionRequest
  });
});

app.put("/api/account/profile", authenticate, (req, res) => {
  const body = req.body;
  const allowedFields = new Set(["displayName", "username"]);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length === 0 ||
    Object.keys(body).some(field => !allowedFields.has(field))
  ) {
    return res.status(400).json({ message: "Provide a display name and/or username." });
  }
  const current = getAccountProfile(req.userId);
  if (!current) return res.status(404).json({ message: "Account not found." });

  let displayName = current.name;
  if (body.displayName !== undefined) {
    if (typeof body.displayName !== "string") {
      return res.status(400).json({ message: "Display name must be text." });
    }
    displayName = body.displayName.trim();
    if (displayName.length < 2 || displayName.length > 50) {
      return res.status(400).json({ message: "Display name must be 2–50 characters." });
    }
  }

  let username = current.username;
  if (body.username !== undefined) {
    username = normalizeUsername(body.username);
    if (!username) {
      return res.status(400).json({
        message: "Username must be 3–24 letters, numbers, dots, or underscores and start with a letter or number."
      });
    }
    const existing = db.prepare(`
      SELECT id FROM users
      WHERE username = ? COLLATE NOCASE AND id != ?
    `).get(username, req.userId);
    if (existing) return res.status(409).json({ message: "That username is already in use." });
  }

  try {
    db.prepare("UPDATE users SET name = ?, username = ? WHERE id = ?")
      .run(displayName, username, req.userId);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ message: "That username is already in use." });
    }
    throw error;
  }
  res.json({ profile: getAccountProfile(req.userId) });
});

app.put("/api/account/settings", authenticate, (req, res) => {
  const body = req.body;
  const allowedFields = new Set([
    "theme", "language", "accountVisibility", "notifications"
  ]);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length === 0 ||
    Object.keys(body).some(field => !allowedFields.has(field))
  ) {
    return res.status(400).json({ message: "Provide valid account preferences." });
  }
  if (body.theme !== undefined && !["dark", "light", "system"].includes(body.theme)) {
    return res.status(400).json({ message: "Theme must be dark, light, or system." });
  }
  if (body.language !== undefined && !["en", "hi"].includes(body.language)) {
    return res.status(400).json({ message: "Language must be English or Hindi." });
  }
  if (
    body.accountVisibility !== undefined &&
    !["public", "private"].includes(body.accountVisibility)
  ) {
    return res.status(400).json({ message: "Account visibility must be public or private." });
  }
  const notificationUpdates = body.notifications;
  if (notificationUpdates !== undefined && (
    !notificationUpdates ||
    typeof notificationUpdates !== "object" ||
    Array.isArray(notificationUpdates) ||
    Object.keys(notificationUpdates).length === 0 ||
    Object.keys(notificationUpdates).some(key =>
      !Object.prototype.hasOwnProperty.call(notificationPreferenceColumns, key)
    ) ||
    Object.values(notificationUpdates).some(value => typeof value !== "boolean")
  )) {
    return res.status(400).json({ message: "Notification preferences must be boolean values." });
  }

  const assignments = [];
  const values = [];
  if (body.theme !== undefined) {
    assignments.push("theme = ?");
    values.push(body.theme);
  }
  if (body.language !== undefined) {
    assignments.push("language = ?");
    values.push(body.language);
  }
  if (body.accountVisibility !== undefined) {
    assignments.push("account_visibility = ?");
    values.push(body.accountVisibility);
  }
  for (const [key, enabled] of Object.entries(notificationUpdates || {})) {
    assignments.push(`${notificationPreferenceColumns[key]} = ?`);
    values.push(enabled ? 1 : 0);
  }
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO account_preferences (user_id) VALUES (?)")
      .run(req.userId);
    db.prepare(`
      UPDATE account_preferences
      SET ${assignments.join(", ")}, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?
    `).run(...values, req.userId);
  }).immediate();
  res.json({ preferences: getAccountPreferences(req.userId) });
});

app.put("/api/account/password", authenticate, async (req, res) => {
  const body = req.body;
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(field =>
      !["currentPassword", "newPassword", "confirmPassword"].includes(field)
    ) ||
    typeof body.currentPassword !== "string" ||
    typeof body.newPassword !== "string" ||
    typeof body.confirmPassword !== "string" ||
    body.newPassword.length < 10 ||
    body.newPassword.length > 128 ||
    body.newPassword !== body.confirmPassword ||
    body.newPassword === body.currentPassword
  ) {
    return res.status(400).json({
      message: "Provide the current password and a matching new password of 10–128 characters."
    });
  }
  const account = db.prepare(`
    SELECT password_hash, auth_version FROM users WHERE id = ?
  `).get(req.userId);
  if (!account || !(await bcrypt.compare(body.currentPassword, account.password_hash))) {
    return res.status(403).json({ message: "Current password is incorrect." });
  }

  const passwordHash = await bcrypt.hash(body.newPassword, 12);
  const nextAuthVersion = Number(account.auth_version || 0) + 1;
  db.prepare(`
    UPDATE users SET password_hash = ?, auth_version = ? WHERE id = ?
  `).run(passwordHash, nextAuthVersion, req.userId);
  const token = jwt.sign(
    { userId: req.userId, authVersion: nextAuthVersion },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );
  res.json({ message: "Password changed. Other active sessions have been signed out.", token });
});

app.get("/api/account/watch-history", authenticate, (req, res) => {
  const videos = db.prepare(`
    SELECT videos.id, videos.user_id, videos.title, videos.description,
           videos.category, videos.upload_type, videos.created_at,
           history.last_watched_at AS lastWatchedAt,
           history.watch_count AS watchCount,
           COALESCE(channels.channel_name, users.name) AS channel_name
    FROM user_watch_history history
    JOIN videos ON videos.id = history.video_id
    JOIN users ON users.id = videos.user_id
    LEFT JOIN channels ON channels.user_id = videos.user_id
    WHERE history.user_id = ?
      AND videos.status = 'approved'
      AND videos.visibility = 'public'
    ORDER BY history.last_watched_at DESC, videos.id DESC
    LIMIT 100
  `).all(req.userId);
  res.json({ videos });
});

app.delete("/api/account/watch-history", authenticate, (req, res) => {
  const result = db.prepare(
    "DELETE FROM user_watch_history WHERE user_id = ?"
  ).run(req.userId);
  res.json({ clearedCount: result.changes });
});

app.delete("/api/account/watch-history/:videoId", authenticate, (req, res) => {
  const videoId = Number(req.params.videoId);
  if (!Number.isSafeInteger(videoId) || videoId < 1) {
    return res.status(400).json({ message: "Invalid video ID." });
  }
  const result = db.prepare(`
    DELETE FROM user_watch_history WHERE user_id = ? AND video_id = ?
  `).run(req.userId, videoId);
  if (!result.changes) return res.status(404).json({ message: "History item not found." });
  res.json({ message: "History item removed." });
});

app.post("/api/account/deletion-request", authenticate, async (req, res) => {
  if (req.userRole !== "creator") {
    return res.status(403).json({ message: "Administrator accounts cannot request self-service deletion." });
  }
  const body = req.body;
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(field => !["password", "confirmation"].includes(field)) ||
    body.confirmation !== "DELETE" ||
    typeof body.password !== "string"
  ) {
    return res.status(400).json({ message: "Enter DELETE and confirm your current password." });
  }
  const account = db.prepare(
    "SELECT password_hash FROM users WHERE id = ?"
  ).get(req.userId);
  if (!account || !(await bcrypt.compare(body.password, account.password_hash))) {
    return res.status(403).json({ message: "Current password is incorrect." });
  }
  try {
    const requestId = db.transaction(() => {
      const existing = db.prepare(`
        SELECT id FROM account_deletion_requests
        WHERE user_id = ? AND status = 'pending'
      `).get(req.userId);
      if (existing) return null;
      const result = db.prepare(`
        INSERT INTO account_deletion_requests (user_id) VALUES (?)
      `).run(req.userId);
      return Number(result.lastInsertRowid);
    }).immediate();
    if (!requestId) {
      return res.status(409).json({ message: "A deletion request is already pending." });
    }
    res.status(201).json({
      requestId,
      status: "pending",
      message: "Deletion request submitted for review. Your account and content remain active."
    });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ message: "A deletion request is already pending." });
    }
    throw error;
  }
});

app.delete("/api/account/deletion-request", authenticate, async (req, res) => {
  const body = req.body;
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(field => field !== "password") ||
    typeof body.password !== "string"
  ) {
    return res.status(400).json({ message: "Confirm the current password to cancel the request." });
  }
  const account = db.prepare(
    "SELECT password_hash FROM users WHERE id = ?"
  ).get(req.userId);
  if (!account || !(await bcrypt.compare(body.password, account.password_hash))) {
    return res.status(403).json({ message: "Current password is incorrect." });
  }
  const result = db.prepare(`
    UPDATE account_deletion_requests
    SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP
    WHERE user_id = ? AND status = 'pending'
  `).run(req.userId);
  if (!result.changes) return res.status(404).json({ message: "No pending deletion request." });
  res.json({ status: "cancelled" });
});

app.get("/api/admin/account-deletion-requests", authenticate, requireAdmin, (req, res) => {
  const requests = db.prepare(`
    SELECT requests.id, requests.user_id AS userId,
           users.name AS displayName, users.username, users.email,
           requests.status, requests.requested_at AS requestedAt
    FROM account_deletion_requests requests
    JOIN users ON users.id = requests.user_id
    WHERE requests.status = 'pending'
    ORDER BY requests.requested_at ASC, requests.id ASC
  `).all();
  res.json({ requests });
});

// UPLOAD VIDEO
app.post(
  "/api/videos/upload",
  authenticate,
  (req, res, next) => {
    videoUpload.single("video")(req, res, (error) => {
      if (error) {
        if (error.code === "LIMIT_FILE_SIZE") {
          return res.status(400).json({
            message: "Video size must be 100 MB or less."
          });
        }
        return res.status(400).json({
          message: error.message
        });
      }
      next();
    });
  },
  (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          message: "Please select a video."
        });
      }

      const {
        title,
        description = "",
        category,
        visibility = "private",
        uploadType = "Regular Video",
        durationSeconds
      } = req.body;

      const validUploadType =
        ["Regular Video", "Short Video"].includes(uploadType)
          ? uploadType
          : null;
      const duration =
        durationSeconds === undefined || durationSeconds === ""
          ? null
          : Number(durationSeconds);

      if (
        typeof title !== "string" ||
        title.trim().length < 3 ||
        title.trim().length > 100 ||
        typeof description !== "string" ||
        description.length > 2000 ||
        typeof category !== "string" ||
        category.trim().length < 2 ||
        category.trim().length > 40 ||
        !allowedCategories.has(category.trim()) ||
        !["private", "unlisted", "public"].includes(visibility) ||
        !validUploadType ||
        (duration !== null &&
          (!Number.isFinite(duration) || duration < 0 || duration > 86400))
      ) {
        fs.unlinkSync(req.file.path);

        return res.status(400).json({
          message: "Invalid video details."
        });
      }

      const shareToken =
        visibility === "unlisted" ? crypto.randomUUID() : null;
      const result = db.prepare(`
        INSERT INTO videos
        (user_id, title, description, category, filename, upload_type,
         visibility, status, rejection_reason, share_token, duration_seconds)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)
      `).run(
        req.userId,
        title.trim(),
        description.trim(),
        category.trim(),
        req.file.filename,
        validUploadType,
        visibility,
        shareToken,
        duration
      );

      res.status(201).json({
        message: "Video uploaded successfully. Waiting for review.",
        videoId: Number(result.lastInsertRowid),
        uploadType: validUploadType,
        status: "pending"
      });
    } catch (error) {
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }

      console.error(error);
      res.status(500).json({ message: "Video upload failed." });
    }
  }
);

// CREATOR'S VIDEOS
app.get("/api/videos/my", authenticate, (req, res) => {
  const videos = db.prepare(`
    SELECT id, title, description, category,
           upload_type, visibility, status, rejection_reason, created_at,
           thumbnail_filename,
           (SELECT COUNT(*) FROM video_views WHERE video_id = videos.id) AS views,
           (SELECT COUNT(*) FROM video_likes WHERE video_id = videos.id) AS likes,
           CASE
             WHEN visibility = 'unlisted'
               AND status = 'approved'
               AND share_token IS NOT NULL
             THEN '/api/videos/unlisted/' || share_token || '/stream'
             ELSE NULL
           END AS share_url
    FROM videos
    WHERE user_id = ?
    ORDER BY id DESC
  `).all(req.userId);

  res.json({ videos });
});

function isValidAnalyticsDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function getAnalyticsFilters(req, res) {
  const granularity = req.query.granularity === undefined
    ? "day"
    : req.query.granularity;
  if (!["day", "week", "month"].includes(granularity)) {
    res.status(400).json({ message: "Granularity must be day, week, or month." });
    return null;
  }

  const today = db.prepare("SELECT date('now') AS today").get().today;
  const endDate = req.query.endDate === undefined ? today : req.query.endDate;
  if (!isValidAnalyticsDate(endDate)) {
    res.status(400).json({
      message: "Choose a valid date range no longer than ten years."
    });
    return null;
  }
  const startDate = req.query.startDate === undefined
    ? db.prepare("SELECT date(?, '-29 days') AS start").get(endDate).start
    : req.query.startDate;
  if (
    !isValidAnalyticsDate(startDate) ||
    !isValidAnalyticsDate(endDate) ||
    startDate > endDate ||
    Date.parse(`${endDate}T00:00:00.000Z`) -
      Date.parse(`${startDate}T00:00:00.000Z`) > 3660 * 24 * 60 * 60 * 1000
  ) {
    res.status(400).json({
      message: "Choose a valid date range no longer than ten years."
    });
    return null;
  }
  return { startDate, endDate, granularity };
}

function getAnalyticsBucketKeys(startDate, endDate, granularity) {
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  if (granularity === "month") {
    start.setUTCDate(1);
    const keys = [];
    while (start <= end) {
      keys.push(start.toISOString().slice(0, 7));
      start.setUTCMonth(start.getUTCMonth() + 1);
    }
    return keys;
  }

  if (granularity === "week") {
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    const keys = [];
    while (start <= end) {
      keys.push(start.toISOString().slice(0, 10));
      start.setUTCDate(start.getUTCDate() + 7);
    }
    return keys;
  }

  const keys = [];
  while (start <= end) {
    keys.push(start.toISOString().slice(0, 10));
    start.setUTCDate(start.getUTCDate() + 1);
  }
  return keys;
}

function getAnalyticsSeries(userId, filters) {
  const bucketExpression = filters.granularity === "day"
    ? "date(event_time)"
    : filters.granularity === "month"
    ? "strftime('%Y-%m', event_time)"
    : "date(event_time, '-' || ((CAST(strftime('%w', event_time) AS INTEGER) + 6) % 7) || ' days')";
  const viewsOwnerFilter = userId === null
    ? "videos.user_id IN (SELECT id FROM users WHERE role = 'creator')"
    : "videos.user_id = ?";
  const subscriberOwnerFilter = userId === null
    ? "channel_user_id IN (SELECT id FROM users WHERE role = 'creator')"
    : "channel_user_id = ?";
  const ownerParams = userId === null ? [] : [userId];
  const rows = db.prepare(`
    WITH events AS (
      SELECT video_views.viewed_at AS event_time, 'view' AS kind, 1 AS amount
      FROM video_views
      JOIN videos ON videos.id = video_views.video_id
      WHERE ${viewsOwnerFilter}
      UNION ALL
      SELECT video_likes.created_at, 'like', 1
      FROM video_likes
      JOIN videos ON videos.id = video_likes.video_id
      WHERE ${viewsOwnerFilter}
      UNION ALL
      SELECT video_comments.created_at, 'comment', 1
      FROM video_comments
      JOIN videos ON videos.id = video_comments.video_id
      WHERE ${viewsOwnerFilter}
      UNION ALL
      SELECT channel_subscription_events.created_at, 'subscriber',
             CASE channel_subscription_events.action
               WHEN 'subscribed' THEN 1 ELSE -1
             END
      FROM channel_subscription_events
      WHERE ${subscriberOwnerFilter}
    )
    SELECT ${bucketExpression} AS bucket,
           SUM(CASE WHEN kind = 'view' THEN 1 ELSE 0 END) AS views,
           SUM(CASE WHEN kind = 'like' THEN 1 ELSE 0 END) AS likes,
           SUM(CASE WHEN kind = 'comment' THEN 1 ELSE 0 END) AS comments,
           SUM(CASE WHEN kind = 'subscriber' AND amount > 0 THEN 1 ELSE 0 END) AS new_subscribers,
           SUM(CASE WHEN kind = 'subscriber' AND amount < 0 THEN 1 ELSE 0 END) AS unsubscribes,
           SUM(CASE WHEN kind = 'subscriber' THEN amount ELSE 0 END) AS subscriber_growth
    FROM events
    WHERE event_time >= ? AND event_time < date(?, '+1 day')
    GROUP BY bucket
    ORDER BY bucket
  `).all(
    ...ownerParams,
    ...ownerParams,
    ...ownerParams,
    ...ownerParams,
    filters.startDate,
    filters.endDate
  );
  const rowByBucket = new Map(rows.map(row => [row.bucket, row]));
  return getAnalyticsBucketKeys(
    filters.startDate,
    filters.endDate,
    filters.granularity
  ).map(bucket => {
    const row = rowByBucket.get(bucket);
    return {
      bucket,
      views: Number(row?.views || 0),
      likes: Number(row?.likes || 0),
      comments: Number(row?.comments || 0),
      newSubscribers: Number(row?.new_subscribers || 0),
      unsubscribes: Number(row?.unsubscribes || 0),
      subscriberGrowth: Number(row?.subscriber_growth || 0)
    };
  });
}

function getOwnerVideoPerformance(userId, filters) {
  return db.prepare(`
    SELECT videos.id, videos.title, videos.upload_type, videos.status,
           videos.visibility, videos.created_at,
           (SELECT COUNT(*) FROM video_views
             WHERE video_id = videos.id) AS views,
           (SELECT COUNT(*) FROM video_likes
             WHERE video_id = videos.id) AS likes,
           (SELECT COUNT(*) FROM video_comments
             WHERE video_id = videos.id) AS comments,
           (SELECT COUNT(*) FROM video_views
             WHERE video_id = videos.id AND viewed_at >= ?
               AND viewed_at < date(?, '+1 day')) AS period_views,
           (SELECT COUNT(*) FROM video_likes
             WHERE video_id = videos.id AND created_at >= ?
               AND created_at < date(?, '+1 day')) AS period_likes,
           (SELECT COUNT(*) FROM video_comments
             WHERE video_id = videos.id AND created_at >= ?
               AND created_at < date(?, '+1 day')) AS period_comments
    FROM videos
    WHERE videos.user_id = ?
    ORDER BY period_views DESC, views DESC, videos.created_at DESC, videos.id DESC
  `).all(
    filters.startDate,
    filters.endDate,
    filters.startDate,
    filters.endDate,
    filters.startDate,
    filters.endDate,
    userId
  ).map(video => ({
    id: Number(video.id),
    title: video.title,
    uploadType: video.upload_type,
    status: video.status,
    visibility: video.visibility,
    createdAt: video.created_at,
    views: Number(video.views),
    likes: Number(video.likes),
    comments: Number(video.comments),
    periodViews: Number(video.period_views),
    periodLikes: Number(video.period_likes),
    periodComments: Number(video.period_comments)
  }));
}

function sumAnalyticsSeries(series) {
  return series.reduce((totals, point) => ({
    views: totals.views + point.views,
    likes: totals.likes + point.likes,
    comments: totals.comments + point.comments,
    newSubscribers: totals.newSubscribers + point.newSubscribers,
    unsubscribes: totals.unsubscribes + point.unsubscribes,
    subscriberGrowth: totals.subscriberGrowth + point.subscriberGrowth
  }), {
    views: 0,
    likes: 0,
    comments: 0,
    newSubscribers: 0,
    unsubscribes: 0,
    subscriberGrowth: 0
  });
}

function summarizeVideoTypes(videos) {
  const summary = {
    regular: {
      videoCount: 0, views: 0, likes: 0, comments: 0,
      periodViews: 0, periodLikes: 0, periodComments: 0
    },
    shorts: {
      videoCount: 0, views: 0, likes: 0, comments: 0,
      periodViews: 0, periodLikes: 0, periodComments: 0
    }
  };
  for (const video of videos) {
    const type = video.uploadType === "Short Video" ? "shorts" : "regular";
    summary[type].videoCount += 1;
    summary[type].views += video.views;
    summary[type].likes += video.likes;
    summary[type].comments += video.comments;
    summary[type].periodViews += video.periodViews;
    summary[type].periodLikes += video.periodLikes;
    summary[type].periodComments += video.periodComments;
  }
  return summary;
}

function getCreatorAnalytics(userId, filters) {
  const totals = db.prepare(`
    SELECT COUNT(*) AS video_count,
           COALESCE(SUM((SELECT COUNT(*) FROM video_views
             WHERE video_id = videos.id)), 0) AS views,
           COALESCE(SUM((SELECT COUNT(*) FROM video_likes
             WHERE video_id = videos.id)), 0) AS likes,
           COALESCE(SUM((SELECT COUNT(*) FROM video_comments
             WHERE video_id = videos.id)), 0) AS comments
    FROM videos
    WHERE user_id = ?
  `).get(userId);
  const subscribers = db.prepare(`
    SELECT COUNT(*) AS count
    FROM channel_subscriptions WHERE channel_user_id = ?
  `).get(userId).count;
  const series = getAnalyticsSeries(userId, filters);
  const videos = getOwnerVideoPerformance(userId, filters);
  const period = sumAnalyticsSeries(series);
  return {
    dateRange: { startDate: filters.startDate, endDate: filters.endDate },
    granularity: filters.granularity,
    totals: {
      videoCount: Number(totals.video_count),
      views: Number(totals.views),
      subscribers: Number(subscribers),
      likes: Number(totals.likes),
      comments: Number(totals.comments)
    },
    period,
    series,
    videos,
    topVideos: videos.filter(video => video.periodViews > 0).slice(0, 5),
    recentVideos: [...videos]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 5),
    byType: summarizeVideoTypes(videos),
    subscriberHistoryNote:
      "Historical growth starts with currently active subscriptions; changes are tracked from rollout onward.",
    videoCount: Number(totals.video_count),
    views: Number(totals.views),
    subscribers: Number(subscribers),
    likes: Number(totals.likes),
    comments: Number(totals.comments)
  };
}

function getAdminCreatorOverview(filters) {
  const creators = db.prepare(`
    SELECT users.id AS userId, users.name AS username,
           COALESCE(channels.channel_name, users.name) AS channelName,
           (SELECT COUNT(*) FROM videos WHERE videos.user_id = users.id) AS videoCount,
           (SELECT COUNT(*) FROM video_views
             JOIN videos ON videos.id = video_views.video_id
             WHERE videos.user_id = users.id) AS views,
           (SELECT COUNT(*) FROM video_likes
             JOIN videos ON videos.id = video_likes.video_id
             WHERE videos.user_id = users.id) AS likes,
           (SELECT COUNT(*) FROM video_comments
             JOIN videos ON videos.id = video_comments.video_id
             WHERE videos.user_id = users.id) AS comments,
           (SELECT COUNT(*) FROM channel_subscriptions
             WHERE channel_user_id = users.id) AS subscribers,
           (SELECT COUNT(*) FROM video_views
             JOIN videos ON videos.id = video_views.video_id
             WHERE videos.user_id = users.id AND video_views.viewed_at >= ?
               AND video_views.viewed_at < date(?, '+1 day')) AS periodViews,
           (SELECT COUNT(*) FROM video_likes
             JOIN videos ON videos.id = video_likes.video_id
             WHERE videos.user_id = users.id AND video_likes.created_at >= ?
               AND video_likes.created_at < date(?, '+1 day')) AS periodLikes,
           (SELECT COUNT(*) FROM video_comments
             JOIN videos ON videos.id = video_comments.video_id
             WHERE videos.user_id = users.id AND video_comments.created_at >= ?
               AND video_comments.created_at < date(?, '+1 day')) AS periodComments,
           (SELECT SUM(CASE action WHEN 'subscribed' THEN 1 ELSE -1 END)
             FROM channel_subscription_events
             WHERE channel_user_id = users.id AND created_at >= ?
               AND created_at < date(?, '+1 day')) AS subscriberGrowth
    FROM users
    LEFT JOIN channels ON channels.user_id = users.id
    WHERE users.role = 'creator'
    ORDER BY users.name COLLATE NOCASE, users.id
  `).all(
    filters.startDate, filters.endDate,
    filters.startDate, filters.endDate,
    filters.startDate, filters.endDate,
    filters.startDate, filters.endDate
  ).map(creator => ({
    userId: Number(creator.userId),
    username: creator.username,
    channelName: creator.channelName,
    videoCount: Number(creator.videoCount),
    views: Number(creator.views),
    likes: Number(creator.likes),
    comments: Number(creator.comments),
    subscribers: Number(creator.subscribers),
    periodViews: Number(creator.periodViews),
    periodLikes: Number(creator.periodLikes),
    periodComments: Number(creator.periodComments),
    subscriberGrowth: Number(creator.subscriberGrowth || 0)
  }));
  const series = getAnalyticsSeries(null, filters);
  const period = sumAnalyticsSeries(series);
  const totals = creators.reduce((summary, creator) => ({
    creatorCount: summary.creatorCount + 1,
    videoCount: summary.videoCount + creator.videoCount,
    views: summary.views + creator.views,
    likes: summary.likes + creator.likes,
    comments: summary.comments + creator.comments,
    subscribers: summary.subscribers + creator.subscribers
  }), {
    creatorCount: 0,
    videoCount: 0,
    views: 0,
    likes: 0,
    comments: 0,
    subscribers: 0
  });
  const topVideos = db.prepare(`
    SELECT videos.id, videos.user_id AS userId, users.name AS username,
           COALESCE(channels.channel_name, users.name) AS channelName,
           videos.title, videos.upload_type AS uploadType,
           videos.status, videos.visibility,
           (SELECT COUNT(*) FROM video_views
             WHERE video_id = videos.id) AS views,
           (SELECT COUNT(*) FROM video_likes
             WHERE video_id = videos.id) AS likes,
           (SELECT COUNT(*) FROM video_comments
             WHERE video_id = videos.id) AS comments,
           (SELECT COUNT(*) FROM video_views
             WHERE video_id = videos.id AND viewed_at >= ?
               AND viewed_at < date(?, '+1 day')) AS periodViews,
           (SELECT COUNT(*) FROM video_likes
             WHERE video_id = videos.id AND created_at >= ?
               AND created_at < date(?, '+1 day')) AS periodLikes,
           (SELECT COUNT(*) FROM video_comments
             WHERE video_id = videos.id AND created_at >= ?
               AND created_at < date(?, '+1 day')) AS periodComments
    FROM videos
    JOIN users ON users.id = videos.user_id AND users.role = 'creator'
    LEFT JOIN channels ON channels.user_id = users.id
    ORDER BY periodViews DESC, views DESC, videos.id DESC
    LIMIT 10
  `).all(
    filters.startDate, filters.endDate,
    filters.startDate, filters.endDate,
    filters.startDate, filters.endDate
  ).map(video => ({
    ...video,
    id: Number(video.id),
    userId: Number(video.userId),
    views: Number(video.views),
    likes: Number(video.likes),
    comments: Number(video.comments),
    periodViews: Number(video.periodViews),
    periodLikes: Number(video.periodLikes),
    periodComments: Number(video.periodComments)
  })).filter(video => video.periodViews > 0);
  return {
    dateRange: { startDate: filters.startDate, endDate: filters.endDate },
    granularity: filters.granularity,
    totals,
    period,
    series,
    creators,
    topVideos,
    subscriberHistoryNote:
      "Historical growth starts with currently active subscriptions; changes are tracked from rollout onward."
  };
}

app.get("/api/creator/analytics", authenticate, (req, res) => {
  const filters = getAnalyticsFilters(req, res);
  if (!filters) return;
  res.json({ analytics: getCreatorAnalytics(req.userId, filters) });
});

app.get("/api/admin/analytics", authenticate, requireAdmin, (req, res) => {
  const filters = getAnalyticsFilters(req, res);
  if (!filters) return;
  res.json({ analytics: getAdminCreatorOverview(filters) });
});

function getMonetizationRequirements() {
  const row = db.prepare(`
    SELECT minimum_subscribers AS minimumSubscribers,
           watch_hours_target AS watchHoursTarget,
           shorts_views_target AS shortsViewsTarget,
           watch_hours_window_days AS watchHoursWindowDays,
           shorts_views_window_days AS shortsViewsWindowDays,
           updated_at AS updatedAt
    FROM monetization_requirements WHERE id = 1
  `).get();
  return {
    minimumSubscribers: Number(row.minimumSubscribers),
    watchHoursTarget: Number(row.watchHoursTarget),
    shortsViewsTarget: Number(row.shortsViewsTarget),
    watchHoursWindowDays: Number(row.watchHoursWindowDays),
    shortsViewsWindowDays: Number(row.shortsViewsWindowDays),
    updatedAt: row.updatedAt
  };
}

function getMonetizationEligibility(userId, requirements = getMonetizationRequirements()) {
  const stats = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM channel_subscriptions
       WHERE channel_user_id = ?) AS subscribers,
      (SELECT COALESCE(SUM(sessions.watched_seconds), 0)
       FROM video_watch_sessions sessions
       JOIN videos ON videos.id = sessions.video_id
       WHERE videos.user_id = ? AND videos.status = 'approved'
         AND videos.visibility = 'public'
         AND videos.upload_type = 'Regular Video'
         AND sessions.updated_at >= date(
           'now', '-' || ? || ' days'
         )) AS watch_seconds,
      (SELECT COUNT(*) FROM video_views views
       JOIN videos ON videos.id = views.video_id
       LEFT JOIN users viewer ON viewer.id = views.viewer_id
       WHERE videos.user_id = ? AND videos.status = 'approved'
         AND videos.visibility = 'public'
         AND videos.upload_type = 'Short Video'
         AND (views.viewer_id IS NULL OR views.viewer_id != videos.user_id)
         AND (viewer.id IS NULL OR viewer.role != 'admin')
         AND views.viewed_at >= date(
           'now', '-' || ? || ' days'
         )) AS shorts_views
  `).get(
    userId,
    userId,
    requirements.watchHoursWindowDays,
    userId,
    requirements.shortsViewsWindowDays
  );
  const subscribers = Number(stats.subscribers);
  const watchSeconds = Number(stats.watch_seconds);
  const shortsViews = Number(stats.shorts_views);
  const watchHours = watchSeconds / 3600;
  const qualifiesByWatchHours = watchHours >= requirements.watchHoursTarget;
  const qualifiesByShortsViews = shortsViews >= requirements.shortsViewsTarget;
  return {
    status: subscribers >= requirements.minimumSubscribers &&
      (qualifiesByWatchHours || qualifiesByShortsViews)
      ? "eligible"
      : "not_eligible",
    eligible: subscribers >= requirements.minimumSubscribers &&
      (qualifiesByWatchHours || qualifiesByShortsViews),
    qualifiesBy: qualifiesByWatchHours
      ? "watch_hours"
      : qualifiesByShortsViews
      ? "shorts_views"
      : null,
    subscribers: {
      current: subscribers,
      required: requirements.minimumSubscribers,
      progress: Math.min(100, subscribers / requirements.minimumSubscribers * 100)
    },
    watchHours: {
      current: Number(watchHours.toFixed(2)),
      required: requirements.watchHoursTarget,
      windowDays: requirements.watchHoursWindowDays,
      progress: Math.min(100, watchHours / requirements.watchHoursTarget * 100)
    },
    shortsViews: {
      current: shortsViews,
      required: requirements.shortsViewsTarget,
      windowDays: requirements.shortsViewsWindowDays,
      progress: Math.min(100, shortsViews / requirements.shortsViewsTarget * 100)
    },
    rules: "At least the subscriber threshold and either public watch hours or public Shorts views."
  };
}

function getCreatorRevenue(userId) {
  const totals = db.prepare(`
    SELECT COUNT(*) AS record_count,
           COALESCE(SUM(revenue_cents), 0) AS total_cents,
           COALESCE(SUM(CASE WHEN videos.upload_type = 'Short Video'
             THEN revenue_cents ELSE 0 END), 0) AS shorts_cents,
           COALESCE(SUM(CASE WHEN videos.upload_type = 'Regular Video'
             THEN revenue_cents ELSE 0 END), 0) AS regular_cents
    FROM monetization_revenue_records revenue
    LEFT JOIN videos ON videos.id = revenue.video_id
    WHERE revenue.creator_user_id = ? AND revenue.status = 'verified'
  `).get(userId);
  const monthlyReports = db.prepare(`
    SELECT reporting_month AS month, SUM(revenue_cents) AS revenueCents,
           COUNT(*) AS recordCount
    FROM monetization_revenue_records
    WHERE creator_user_id = ? AND status = 'verified'
    GROUP BY reporting_month
    ORDER BY reporting_month DESC
    LIMIT 24
  `).all(userId).map(row => ({
    month: row.month,
    revenueCents: Number(row.revenueCents),
    recordCount: Number(row.recordCount)
  }));
  const videoReports = db.prepare(`
    SELECT revenue.video_id AS videoId,
           COALESCE(videos.title, 'Unassigned video') AS title,
           COALESCE(videos.upload_type, 'Unassigned') AS uploadType,
           SUM(revenue.revenue_cents) AS revenueCents,
           COUNT(*) AS recordCount
    FROM monetization_revenue_records revenue
    LEFT JOIN videos ON videos.id = revenue.video_id
    WHERE revenue.creator_user_id = ? AND revenue.status = 'verified'
    GROUP BY revenue.video_id
    ORDER BY revenueCents DESC
  `).all(userId).map(row => ({
    videoId: row.videoId === null ? null : Number(row.videoId),
    title: row.title,
    uploadType: row.uploadType,
    revenueCents: Number(row.revenueCents),
    recordCount: Number(row.recordCount)
  }));
  return {
    adNetworkConnected: false,
    estimatedRevenueCents: null,
    totalEarningsCents: Number(totals.total_cents),
    verifiedRecordCount: Number(totals.record_count),
    byType: {
      regularVideoCents: Number(totals.regular_cents),
      shortsCents: Number(totals.shorts_cents)
    },
    monthlyReports,
    videoReports
  };
}

function getCreatorMonetizationData(userId) {
  const requirements = getMonetizationRequirements();
  const eligibility = getMonetizationEligibility(userId, requirements);
  const applications = db.prepare(`
    SELECT id, status, creator_statement AS creatorStatement,
           original_content_confirmed AS originalContentConfirmed,
           policy_compliance_confirmed AS policyComplianceConfirmed,
           metrics_snapshot_json AS metricsSnapshot,
           submitted_at AS submittedAt, reviewed_at AS reviewedAt,
           rejection_reason AS rejectionReason
    FROM monetization_applications
    WHERE user_id = ?
    ORDER BY submitted_at DESC, id DESC
  `).all(userId).map(application => ({
    ...application,
    originalContentConfirmed: Boolean(application.originalContentConfirmed),
    policyComplianceConfirmed: Boolean(application.policyComplianceConfirmed),
    metricsSnapshot: JSON.parse(application.metricsSnapshot)
  }));
  const plans = db.prepare(`
    SELECT id, name, monthly_price_cents AS monthlyPriceCents,
           currency, benefits_json AS benefits, is_active AS isActive,
           created_at AS createdAt
    FROM channel_membership_plans
    WHERE creator_user_id = ?
    ORDER BY is_active DESC, created_at DESC, id DESC
  `).all(userId).map(plan => ({
    ...plan,
    id: Number(plan.id),
    monthlyPriceCents: Number(plan.monthlyPriceCents),
    isActive: Boolean(plan.isActive),
    benefits: JSON.parse(plan.benefits)
  }));
  const memberships = db.prepare(`
    SELECT memberships.id, memberships.member_user_id AS memberUserId,
           users.name AS memberName, plans.name AS planName,
           memberships.status, memberships.started_at AS startedAt,
           memberships.expires_at AS expiresAt
    FROM channel_memberships memberships
    JOIN users ON users.id = memberships.member_user_id
    JOIN channel_membership_plans plans ON plans.id = memberships.plan_id
    WHERE memberships.creator_user_id = ?
    ORDER BY memberships.created_at DESC, memberships.id DESC
  `).all(userId).map(membership => ({
    ...membership,
    id: Number(membership.id),
    memberUserId: Number(membership.memberUserId)
  }));
  const supportSettings = db.prepare(`
    SELECT enabled, message, updated_at AS updatedAt
    FROM creator_support_settings WHERE creator_user_id = ?
  `).get(userId);
  const transactions = db.prepare(`
    SELECT id, transaction_type AS type, status, amount_cents AS amountCents,
           currency, created_at AS createdAt, verified_at AS verifiedAt
    FROM monetization_transactions
    WHERE creator_user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 100
  `).all(userId).map(transaction => ({
    ...transaction,
    id: Number(transaction.id),
    amountCents: Number(transaction.amountCents)
  }));
  return {
    requirements,
    eligibility,
    applications,
    revenue: getCreatorRevenue(userId),
    membership: {
      paymentsEnabled: false,
      plans,
      members: memberships
    },
    support: {
      paymentsEnabled: false,
      settings: supportSettings
        ? {
          enabled: Boolean(supportSettings.enabled),
          message: supportSettings.message,
          updatedAt: supportSettings.updatedAt
        }
        : { enabled: false, message: "", updatedAt: null },
      history: transactions.filter(transaction => transaction.type === "support")
    },
    transactions
  };
}

function isCreatorAccount(req, res) {
  if (req.userRole !== "creator") {
    res.status(403).json({ message: "Creator access required." });
    return false;
  }
  return true;
}

app.get("/api/creator/monetization", authenticate, (req, res) => {
  if (!isCreatorAccount(req, res)) return;
  res.json({ monetization: getCreatorMonetizationData(req.userId) });
});

app.post("/api/creator/monetization/applications", authenticate, (req, res) => {
  if (!isCreatorAccount(req, res)) return;
  const body = req.body;
  const allowedFields = new Set([
    "creatorStatement",
    "originalContentConfirmed",
    "policyComplianceConfirmed"
  ]);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(field => !allowedFields.has(field)) ||
    typeof body.creatorStatement !== "string" ||
    body.creatorStatement.trim().length < 20 ||
    body.creatorStatement.trim().length > 2000 ||
    body.originalContentConfirmed !== true ||
    body.policyComplianceConfirmed !== true
  ) {
    return res.status(400).json({
      message: "Provide a 20–2,000 character statement and confirm both policy checks."
    });
  }
  const requirements = getMonetizationRequirements();
  const eligibility = getMonetizationEligibility(req.userId, requirements);
  if (!eligibility.eligible) {
    return res.status(409).json({
      message: "Your channel does not currently meet the monetization requirements.",
      eligibility
    });
  }
  const result = db.transaction(() => {
    const approvedApplication = db.prepare(`
      SELECT id FROM monetization_applications
      WHERE user_id = ? AND status = 'approved'
      LIMIT 1
    `).get(req.userId);
    if (approvedApplication) {
      return { conflict: "This channel already has an approved application." };
    }
    const pendingApplication = db.prepare(`
      SELECT id FROM monetization_applications
      WHERE user_id = ? AND status = 'pending'
      LIMIT 1
    `).get(req.userId);
    if (pendingApplication) {
      return { conflict: "A monetization application is already pending." };
    }
    const insert = db.prepare(`
      INSERT INTO monetization_applications
        (user_id, creator_statement, original_content_confirmed,
         policy_compliance_confirmed, metrics_snapshot_json)
      VALUES (?, ?, 1, 1, ?)
    `).run(
      req.userId,
      body.creatorStatement.trim(),
      JSON.stringify({ requirements, eligibility })
    );
    db.prepare(`
      INSERT INTO monetization_audit_logs
        (application_id, actor_user_id, action, details_json)
      VALUES (?, ?, 'application_submitted', ?)
    `).run(insert.lastInsertRowid, req.userId, JSON.stringify({
      status: "pending",
      eligibility
    }));
    return { applicationId: Number(insert.lastInsertRowid) };
  }).immediate();
  if (result.conflict) {
    return res.status(409).json({ message: result.conflict });
  }
  res.status(201).json({
    applicationId: result.applicationId,
    status: "pending"
  });
});

app.get("/api/admin/monetization", authenticate, requireAdmin, (req, res) => {
  const requirements = getMonetizationRequirements();
  const applications = db.prepare(`
    SELECT applications.id, applications.user_id AS userId,
           users.name AS creatorName, channels.channel_name AS channelName,
           applications.status, applications.creator_statement AS creatorStatement,
           applications.original_content_confirmed AS originalContentConfirmed,
           applications.policy_compliance_confirmed AS policyComplianceConfirmed,
           applications.metrics_snapshot_json AS metricsSnapshot,
           applications.submitted_at AS submittedAt,
           applications.reviewed_at AS reviewedAt,
           applications.rejection_reason AS rejectionReason
    FROM monetization_applications applications
    JOIN users ON users.id = applications.user_id
    LEFT JOIN channels ON channels.user_id = users.id
    ORDER BY CASE applications.status WHEN 'pending' THEN 0 ELSE 1 END,
             applications.submitted_at DESC, applications.id DESC
  `).all().map(application => ({
    ...application,
    id: Number(application.id),
    userId: Number(application.userId),
    originalContentConfirmed: Boolean(application.originalContentConfirmed),
    policyComplianceConfirmed: Boolean(application.policyComplianceConfirmed),
    metricsSnapshot: JSON.parse(application.metricsSnapshot)
  }));
  const revenue = db.prepare(`
    SELECT COUNT(*) AS recordCount,
           COALESCE(SUM(revenue_cents), 0) AS totalEarningsCents
    FROM monetization_revenue_records WHERE status = 'verified'
  `).get();
  const monthlyReports = db.prepare(`
    SELECT reporting_month AS month, SUM(revenue_cents) AS revenueCents,
           COUNT(*) AS recordCount
    FROM monetization_revenue_records
    WHERE status = 'verified'
    GROUP BY reporting_month ORDER BY reporting_month DESC LIMIT 24
  `).all().map(row => ({
    month: row.month,
    revenueCents: Number(row.revenueCents),
    recordCount: Number(row.recordCount)
  }));
  const financeCounts = db.prepare(`
    SELECT transaction_type AS type, status, COUNT(*) AS count,
           COALESCE(SUM(amount_cents), 0) AS amountCents
    FROM monetization_transactions
    GROUP BY transaction_type, status
    ORDER BY transaction_type, status
  `).all().map(row => ({
    ...row,
    count: Number(row.count),
    amountCents: Number(row.amountCents)
  }));
  const auditLogs = db.prepare(`
    SELECT logs.id, logs.application_id AS applicationId,
           logs.actor_user_id AS actorUserId, users.name AS actorName,
           logs.action, logs.details_json AS details,
           logs.created_at AS createdAt
    FROM monetization_audit_logs logs
    LEFT JOIN users ON users.id = logs.actor_user_id
    ORDER BY logs.created_at DESC, logs.id DESC
    LIMIT 100
  `).all().map(log => ({
    ...log,
    id: Number(log.id),
    applicationId: log.applicationId === null ? null : Number(log.applicationId),
    actorUserId: log.actorUserId === null ? null : Number(log.actorUserId),
    details: JSON.parse(log.details)
  }));
  res.json({
    monetization: {
      requirements,
      applications,
      revenue: {
        adNetworkConnected: false,
        totalEarningsCents: Number(revenue.totalEarningsCents),
        verifiedRecordCount: Number(revenue.recordCount),
        monthlyReports
      },
      finance: { paymentsEnabled: false, transactionCounts: financeCounts },
      auditLogs
    }
  });
});

app.put("/api/admin/monetization/requirements", authenticate, requireAdmin, (req, res) => {
  const body = req.body;
  const fields = [
    "minimumSubscribers",
    "watchHoursTarget",
    "shortsViewsTarget",
    "watchHoursWindowDays",
    "shortsViewsWindowDays"
  ];
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length === 0 ||
    Object.keys(body).some(field => !fields.includes(field))
  ) {
    return res.status(400).json({ message: "Provide valid monetization requirements." });
  }
  const current = getMonetizationRequirements();
  const next = { ...current };
  for (const field of fields) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== "number" || !Number.isFinite(body[field])) {
      return res.status(400).json({ message: "Monetization requirements must be numeric." });
    }
    next[field] = body[field];
  }
  if (
    !Number.isInteger(next.minimumSubscribers) ||
    next.minimumSubscribers < 500 ||
    next.minimumSubscribers > 10000000 ||
    next.watchHoursTarget <= 0 ||
    next.watchHoursTarget > 1000000 ||
    !Number.isInteger(next.shortsViewsTarget) ||
    next.shortsViewsTarget < 1 ||
    next.shortsViewsTarget > 1000000000000 ||
    !Number.isInteger(next.watchHoursWindowDays) ||
    next.watchHoursWindowDays < 1 ||
    next.watchHoursWindowDays > 3650 ||
    !Number.isInteger(next.shortsViewsWindowDays) ||
    next.shortsViewsWindowDays < 1 ||
    next.shortsViewsWindowDays > 3650
  ) {
    return res.status(400).json({ message: "Monetization requirements are outside supported limits." });
  }
  db.transaction(() => {
    db.prepare(`
      UPDATE monetization_requirements
      SET minimum_subscribers = ?, watch_hours_target = ?,
          shorts_views_target = ?, watch_hours_window_days = ?,
          shorts_views_window_days = ?, updated_by = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = 1
    `).run(
      next.minimumSubscribers,
      next.watchHoursTarget,
      next.shortsViewsTarget,
      next.watchHoursWindowDays,
      next.shortsViewsWindowDays,
      req.userId
    );
    db.prepare(`
      INSERT INTO monetization_audit_logs
        (actor_user_id, action, details_json)
      VALUES (?, 'requirements_updated', ?)
    `).run(req.userId, JSON.stringify({ previous: current, next }));
  }).immediate();
  res.json({ requirements: getMonetizationRequirements() });
});

app.patch(
  "/api/admin/monetization/applications/:id",
  authenticate,
  requireAdmin,
  (req, res) => {
    const applicationId = Number(req.params.id);
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      return res.status(400).json({ message: "Invalid application ID." });
    }
    const body = req.body;
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some(field => !["status", "rejectionReason"].includes(field)) ||
      !["approved", "rejected"].includes(body.status)
    ) {
      return res.status(400).json({ message: "Choose approved or rejected." });
    }
    const rejectionReason = typeof body.rejectionReason === "string"
      ? body.rejectionReason.trim()
      : "";
    if (body.status === "rejected" && (
      rejectionReason.length < 3 || rejectionReason.length > 500
    )) {
      return res.status(400).json({ message: "A rejection reason of 3–500 characters is required." });
    }
    if (body.status === "approved" && body.rejectionReason !== undefined) {
      return res.status(400).json({ message: "Approval cannot include a rejection reason." });
    }
    const application = db.prepare(`
      SELECT id, user_id, status FROM monetization_applications WHERE id = ?
    `).get(applicationId);
    if (!application) {
      return res.status(404).json({ message: "Application not found." });
    }
    if (application.status !== "pending") {
      return res.status(409).json({ message: "This application has already been reviewed." });
    }
    if (body.status === "approved") {
      const eligibility = getMonetizationEligibility(application.user_id);
      if (!eligibility.eligible) {
        return res.status(409).json({
          message: "The channel no longer meets the current requirements.",
          eligibility
        });
      }
    }
    const changed = db.transaction(() => {
      const result = db.prepare(`
        UPDATE monetization_applications
        SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP,
            rejection_reason = ?
        WHERE id = ? AND status = 'pending'
      `).run(
        body.status,
        req.userId,
        body.status === "rejected" ? rejectionReason : null,
        applicationId
      );
      if (result.changes !== 1) return false;
      db.prepare(`
        INSERT INTO monetization_audit_logs
          (application_id, actor_user_id, action, details_json)
        VALUES (?, ?, ?, ?)
      `).run(
        applicationId,
        req.userId,
        body.status === "approved"
          ? "application_approved"
          : "application_rejected",
        JSON.stringify({
          userId: application.user_id,
          previousStatus: "pending",
          status: body.status,
          rejectionReason: body.status === "rejected" ? rejectionReason : null
        })
      );
      return true;
    }).immediate();
    if (!changed) {
      return res.status(409).json({ message: "This application has already been reviewed." });
    }
    res.json({ applicationId, status: body.status });
  }
);

function parseMembershipPlan(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(field => !["name", "monthlyPrice", "benefits"].includes(field)) ||
    typeof body.name !== "string" ||
    body.name.trim().length < 2 ||
    body.name.trim().length > 40 ||
    typeof body.monthlyPrice !== "number" ||
    !Number.isFinite(body.monthlyPrice) ||
    body.monthlyPrice < 0.99 ||
    body.monthlyPrice > 999.99 ||
    !Array.isArray(body.benefits) ||
    body.benefits.length < 1 ||
    body.benefits.length > 5 ||
    body.benefits.some(benefit =>
      typeof benefit !== "string" ||
      benefit.trim().length < 2 ||
      benefit.trim().length > 120
    )
  ) {
    return null;
  }
  const priceCents = Math.round(body.monthlyPrice * 100);
  if (Math.abs(priceCents / 100 - body.monthlyPrice) > 0.00001) return null;
  const benefits = [...new Set(body.benefits.map(benefit => benefit.trim()))];
  if (benefits.length !== body.benefits.length) return null;
  return {
    name: body.name.trim(),
    monthlyPriceCents: priceCents,
    benefits
  };
}

app.post("/api/creator/membership-plans", authenticate, (req, res) => {
  if (!isCreatorAccount(req, res)) return;
  const plan = parseMembershipPlan(req.body);
  if (!plan) {
    return res.status(400).json({ message: "Provide a valid plan name, monthly price, and 1–5 benefits." });
  }
  const result = db.prepare(`
    INSERT INTO channel_membership_plans
      (creator_user_id, name, monthly_price_cents, benefits_json)
    VALUES (?, ?, ?, ?)
  `).run(
    req.userId,
    plan.name,
    plan.monthlyPriceCents,
    JSON.stringify(plan.benefits)
  );
  res.status(201).json({
    plan: {
      id: Number(result.lastInsertRowid),
      ...plan,
      isActive: true,
      currency: "USD"
    },
    paymentsEnabled: false
  });
});

app.put("/api/creator/membership-plans/:id", authenticate, (req, res) => {
  if (!isCreatorAccount(req, res)) return;
  const planId = Number(req.params.id);
  if (!Number.isSafeInteger(planId) || planId < 1) {
    return res.status(400).json({ message: "Invalid plan ID." });
  }
  const plan = parseMembershipPlan(req.body);
  if (!plan) {
    return res.status(400).json({ message: "Provide a valid plan name, monthly price, and 1–5 benefits." });
  }
  const result = db.prepare(`
    UPDATE channel_membership_plans
    SET name = ?, monthly_price_cents = ?, benefits_json = ?,
        is_active = 1, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND creator_user_id = ?
  `).run(
    plan.name,
    plan.monthlyPriceCents,
    JSON.stringify(plan.benefits),
    planId,
    req.userId
  );
  if (result.changes !== 1) {
    return res.status(404).json({ message: "Membership plan not found." });
  }
  res.json({
    plan: { id: planId, ...plan, isActive: true, currency: "USD" },
    paymentsEnabled: false
  });
});

app.delete("/api/creator/membership-plans/:id", authenticate, (req, res) => {
  if (!isCreatorAccount(req, res)) return;
  const planId = Number(req.params.id);
  if (!Number.isSafeInteger(planId) || planId < 1) {
    return res.status(400).json({ message: "Invalid plan ID." });
  }
  const result = db.prepare(`
    UPDATE channel_membership_plans
    SET is_active = 0, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND creator_user_id = ? AND is_active = 1
  `).run(planId, req.userId);
  if (result.changes !== 1) {
    return res.status(404).json({ message: "Active membership plan not found." });
  }
  res.json({ deactivated: true, paymentsEnabled: false });
});

app.put("/api/creator/monetization/support-settings", authenticate, (req, res) => {
  if (!isCreatorAccount(req, res)) return;
  const body = req.body;
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(field => !["enabled", "message"].includes(field)) ||
    typeof body.enabled !== "boolean" ||
    typeof body.message !== "string" ||
    body.message.trim().length > 500
  ) {
    return res.status(400).json({ message: "Provide a support toggle and a message up to 500 characters." });
  }
  db.prepare(`
    INSERT INTO creator_support_settings
      (creator_user_id, enabled, message, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(creator_user_id) DO UPDATE SET
      enabled = excluded.enabled,
      message = excluded.message,
      updated_at = CURRENT_TIMESTAMP
  `).run(req.userId, body.enabled ? 1 : 0, body.message.trim());
  res.json({
    settings: { enabled: body.enabled, message: body.message.trim() },
    paymentsEnabled: false
  });
});

app.get("/api/channels/:userId/monetization", authenticateOptional, (req, res) => {
  const channelUserId = Number(req.params.userId);
  if (!Number.isSafeInteger(channelUserId) || channelUserId < 1) {
    return res.status(400).json({ message: "Invalid channel ID." });
  }
  if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(channelUserId)) {
    return res.status(404).json({ message: "Channel not found." });
  }
  const visibility = db.prepare(`
    SELECT account_visibility FROM account_preferences WHERE user_id = ?
  `).get(channelUserId)?.account_visibility;
  if (visibility === "private" && req.userId !== channelUserId) {
    return res.status(404).json({ message: "Channel not found." });
  }
  const plans = db.prepare(`
    SELECT id, name, monthly_price_cents AS monthlyPriceCents,
           currency, benefits_json AS benefits
    FROM channel_membership_plans
    WHERE creator_user_id = ? AND is_active = 1
    ORDER BY monthly_price_cents, id
  `).all(channelUserId).map(plan => ({
    ...plan,
    id: Number(plan.id),
    monthlyPriceCents: Number(plan.monthlyPriceCents),
    benefits: JSON.parse(plan.benefits)
  }));
  const settings = db.prepare(`
    SELECT enabled, message FROM creator_support_settings
    WHERE creator_user_id = ?
  `).get(channelUserId);
  res.json({
    paymentsEnabled: false,
    plans,
    support: settings
      ? { enabled: Boolean(settings.enabled), message: settings.message }
      : { enabled: false, message: "" }
  });
});

app.post("/api/channels/:userId/membership-plans/:planId/checkout", authenticate, (req, res) => {
  const channelUserId = Number(req.params.userId);
  const planId = Number(req.params.planId);
  if (
    !Number.isSafeInteger(channelUserId) ||
    channelUserId < 1 ||
    !Number.isSafeInteger(planId) ||
    planId < 1
  ) {
    return res.status(400).json({ message: "Invalid channel or membership plan." });
  }
  return res.status(503).json({
    message: "Payments are not configured. No membership or charge was created."
  });
});

app.post("/api/channels/:userId/support", authenticate, (req, res) => {
  const channelUserId = Number(req.params.userId);
  if (!Number.isSafeInteger(channelUserId) || channelUserId < 1) {
    return res.status(400).json({ message: "Invalid channel ID." });
  }
  return res.status(503).json({
    message: "Payments are not configured. No support payment was recorded."
  });
});

app.get("/api/admin/monetization/payments", authenticate, requireAdmin, (req, res) => {
  const transactions = db.prepare(`
    SELECT transactions.id, transactions.creator_user_id AS creatorUserId,
           creators.name AS creatorName, transactions.payer_user_id AS payerUserId,
           transactions.transaction_type AS type, transactions.status,
           transactions.amount_cents AS amountCents, transactions.currency,
           transactions.provider, transactions.provider_transaction_id AS providerTransactionId,
           transactions.created_at AS createdAt, transactions.verified_at AS verifiedAt
    FROM monetization_transactions transactions
    JOIN users creators ON creators.id = transactions.creator_user_id
    ORDER BY transactions.created_at DESC, transactions.id DESC
    LIMIT 500
  `).all().map(transaction => ({
    ...transaction,
    id: Number(transaction.id),
    creatorUserId: Number(transaction.creatorUserId),
    payerUserId: transaction.payerUserId === null ? null : Number(transaction.payerUserId),
    amountCents: Number(transaction.amountCents)
  }));
  res.json({ paymentsEnabled: false, transactions });
});

function getOwnedVideo(req, res) {
  const videoId = Number(req.params.id);
  if (!Number.isSafeInteger(videoId) || videoId < 1) {
    res.status(400).json({ message: "Invalid video ID." });
    return null;
  }

  const video = db.prepare(
    "SELECT id, user_id, filename, thumbnail_filename FROM videos WHERE id = ?"
  ).get(videoId);
  if (!video) {
    res.status(404).json({ message: "Video not found." });
    return null;
  }
  if (req.userRole !== "admin" && video.user_id !== req.userId) {
    res.status(403).json({ message: "You can only manage your own videos." });
    return null;
  }
  return video;
}

app.put("/api/videos/:id", authenticate, (req, res) => {
  const video = getOwnedVideo(req, res);
  if (!video) return;

  const {
    title,
    description = "",
    category,
    visibility = "private",
    uploadType = "Regular Video"
  } = req.body;

  if (
    typeof title !== "string" ||
    title.trim().length < 3 ||
    title.trim().length > 100 ||
    typeof description !== "string" ||
    description.length > 2000 ||
    typeof category !== "string" ||
    category.trim().length < 2 ||
    category.trim().length > 40 ||
    !["private", "unlisted", "public"].includes(visibility) ||
    !["Regular Video", "Short Video"].includes(uploadType)
  ) {
    return res.status(400).json({ message: "Invalid video details." });
  }

  const existing = db.prepare(
    "SELECT share_token FROM videos WHERE id = ?"
  ).get(video.id);
  let shareToken = existing.share_token;
  if (visibility === "unlisted" && !shareToken) {
    shareToken = crypto.randomUUID();
  } else if (visibility !== "unlisted") {
    shareToken = null;
  }

  db.prepare(`
    UPDATE videos
    SET title = ?, description = ?, category = ?, visibility = ?,
        upload_type = ?, share_token = ?, status = 'pending',
        rejection_reason = NULL
    WHERE id = ?
  `).run(
    title.trim(),
    description.trim(),
    category.trim(),
    visibility,
    uploadType,
    shareToken,
    video.id
  );

  res.json({
    message: "Video updated and resubmitted for review.",
    videoId: video.id,
    status: "pending"
  });
});

app.delete("/api/videos/:id", authenticate, (req, res) => {
  const video = getOwnedVideo(req, res);
  if (!video) return;

  if (!isSafeVideoFilename(video.filename)) {
    return res.status(404).json({ message: "Video not found." });
  }

  const filePath = path.join(uploadDir, video.filename);

  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (error) {
    console.error("Video file deletion failed:", error);
    return res.status(500).json({ message: "Unable to delete video file." });
  }

  db.prepare("DELETE FROM videos WHERE id = ?").run(video.id);

  // Remove the video's thumbnail after its database record is deleted.
  const thumbnailFilename = video.thumbnail_filename;
  if (
    thumbnailFilename &&
    path.basename(thumbnailFilename) === thumbnailFilename &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(thumbnailFilename)
  ) {
    try {
      const thumbnailPath = path.join(videoThumbnailDir, thumbnailFilename);
      if (fs.existsSync(thumbnailPath)) {
        fs.unlinkSync(thumbnailPath);
      }
    } catch (thumbnailError) {
      console.error("Video thumbnail cleanup failed:", thumbnailError);
    }
  }

  res.json({ message: "Video deleted.", videoId: video.id });
});

app.get("/api/videos/public", authenticateOptional, (req, res) => {
  const videos = db.prepare(`
    SELECT v.id, v.user_id, v.title, v.description, v.category,
           v.upload_type, v.visibility, v.status, v.created_at, v.thumbnail_filename,
           COALESCE(c.channel_name, u.name) AS channel_name,
           (SELECT COUNT(*) FROM video_views WHERE video_id = v.id) AS views,
           (SELECT COUNT(*) FROM video_likes WHERE video_id = v.id) AS likes,
           (SELECT COUNT(*) FROM video_comments WHERE video_id = v.id) AS comment_count,
           EXISTS (
             SELECT 1 FROM video_likes
             WHERE video_id = v.id AND user_id = ?
           ) AS is_liked,
           (SELECT COUNT(*) FROM channel_subscriptions
             WHERE channel_user_id = v.user_id) AS subscribers,
           EXISTS (
             SELECT 1 FROM channel_subscriptions
             WHERE channel_user_id = v.user_id AND subscriber_id = ?
           ) AS is_subscribed
    FROM videos v
    JOIN users u ON u.id = v.user_id
    LEFT JOIN channels c ON c.user_id = v.user_id
    WHERE v.visibility = 'public' AND v.status = 'approved'
    ORDER BY v.created_at DESC, v.id DESC
  `).all(req.userId, req.userId);

  res.json({ videos });
});

app.get("/api/videos/shorts", authenticateOptional, (req, res) => {
  const videos = db.prepare(`
    SELECT v.id, v.user_id, v.title, v.description, v.category,
           v.upload_type, v.visibility, v.status, v.created_at, v.thumbnail_filename,
           COALESCE(c.channel_name, u.name) AS channel_name,
           (SELECT COUNT(*) FROM video_views WHERE video_id = v.id) AS views,
           (SELECT COUNT(*) FROM video_likes WHERE video_id = v.id) AS likes,
           (SELECT COUNT(*) FROM video_comments WHERE video_id = v.id) AS comment_count,
           EXISTS (
             SELECT 1 FROM video_likes
             WHERE video_id = v.id AND user_id = ?
           ) AS is_liked,
           (SELECT COUNT(*) FROM channel_subscriptions
             WHERE channel_user_id = v.user_id) AS subscribers,
           EXISTS (
             SELECT 1 FROM channel_subscriptions
             WHERE channel_user_id = v.user_id AND subscriber_id = ?
           ) AS is_subscribed
    FROM videos v
    JOIN users u ON u.id = v.user_id
    LEFT JOIN channels c ON c.user_id = v.user_id
    WHERE v.upload_type = 'Short Video'
      AND v.visibility = 'public'
      AND v.status = 'approved'
    ORDER BY v.created_at DESC, v.id DESC
  `).all(req.userId, req.userId);

  res.json({ videos });
});

app.post(
  "/api/videos/:id/view",
  authenticateOptional,
  limitVideoViewRequests,
  (req, res) => {
  const videoId = Number(req.params.id);
  if (!Number.isSafeInteger(videoId) || videoId < 1) {
    return res.status(400).json({ message: "Invalid video ID." });
  }
  const video = db.prepare(
    "SELECT id FROM videos WHERE id = ? AND status = 'approved' AND visibility = 'public'"
  ).get(videoId);
  if (!video) {
    return res.status(404).json({ message: "Video not found." });
  }
  const anonymousSessionId = req.get("X-MyTube-View-Session");
  if (
    !req.userId &&
    (typeof anonymousSessionId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(anonymousSessionId))
  ) {
    return res.status(400).json({ message: "A valid anonymous view session is required." });
  }

  const now = Date.now();
  const anonymousKey = req.userId
    ? null
    : anonymousViewDedupKey(videoId, anonymousSessionId);
  if (anonymousKey) {
    const lastCountedAt = anonymousViewDedupBuckets.get(anonymousKey);
    if (lastCountedAt && now - lastCountedAt < viewDedupWindowMs) {
      return res.status(200).json({ message: "View already counted.", counted: false });
    }
  }

  const counted = db.transaction(() => {
    if (req.userId) {
      const recentView = db.prepare(`
        SELECT 1
        FROM video_views
        WHERE video_id = ? AND viewer_id = ?
          AND datetime(viewed_at) >= datetime('now', '-30 minutes')
        LIMIT 1
      `).get(videoId, req.userId);
      if (recentView) return false;
    }

    db.prepare(
      "INSERT INTO video_views (video_id, viewer_id) VALUES (?, ?)"
    ).run(videoId, req.userId);
    if (req.userId) {
      db.prepare(`
        INSERT INTO user_watch_history
          (user_id, video_id, last_watched_at, watch_count)
        VALUES (?, ?, CURRENT_TIMESTAMP, 1)
        ON CONFLICT(user_id, video_id) DO UPDATE SET
          last_watched_at = CURRENT_TIMESTAMP,
          watch_count = user_watch_history.watch_count + 1
      `).run(req.userId, videoId);
    }
    return true;
  }).immediate();

  if (!counted) {
    return res.status(200).json({ message: "View already counted.", counted: false });
  }
  if (anonymousKey) {
    anonymousViewDedupBuckets.set(anonymousKey, now);
    pruneAnonymousViewDedupBuckets(now);
  }
  res.status(201).json({ message: "View recorded.", counted: true });
});

app.post("/api/videos/:id/watch-time", authenticate, limitWatchTimeRequests, (req, res) => {
  const videoId = Number(req.params.id);
  const { sessionId, watchedSeconds } = req.body || {};
  if (
    !Number.isSafeInteger(videoId) ||
    videoId < 1 ||
    typeof sessionId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId) ||
    !Number.isFinite(watchedSeconds) ||
    watchedSeconds < 0 ||
    watchedSeconds > 15
  ) {
    return res.status(400).json({ message: "Invalid watch-time payload." });
  }

  const video = db.prepare(`
    SELECT id, user_id, duration_seconds
    FROM videos
    WHERE id = ? AND upload_type = 'Regular Video'
      AND status = 'approved' AND visibility = 'public'
  `).get(videoId);
  if (!video || !Number.isFinite(video.duration_seconds) || video.duration_seconds <= 0) {
    return res.status(404).json({ message: "Public video not found." });
  }
  if (req.userRole === "admin" || req.userId === video.user_id) {
    return res.json({ tracked: false, watchedSeconds: 0 });
  }

  const session = db.prepare(`
    SELECT video_id, viewer_id, watched_seconds, updated_at
    FROM video_watch_sessions
    WHERE session_id = ?
  `).get(sessionId);
  if (!session) {
    if (watchedSeconds !== 0) {
      return res.status(409).json({ message: "Start playback tracking before sending watch time." });
    }
    const recentSession = db.prepare(`
      SELECT session_id, watched_seconds
      FROM video_watch_sessions
      WHERE video_id = ? AND viewer_id = ?
        AND updated_at >= datetime('now', '-60 seconds')
      ORDER BY updated_at DESC
      LIMIT 1
    `).get(videoId, req.userId);
    if (recentSession) {
      return res.json({
        tracked: true,
        sessionId: recentSession.session_id,
        watchedSeconds: Number(recentSession.watched_seconds)
      });
    }
    db.prepare(`
      INSERT INTO video_watch_sessions (
        session_id, video_id, viewer_id, watched_seconds, created_at, updated_at
      ) VALUES (?, ?, ?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(sessionId, videoId, req.userId);
    return res.status(201).json({ tracked: true, sessionId, watchedSeconds: 0 });
  }
  if (session.video_id !== videoId || session.viewer_id !== req.userId) {
    return res.status(409).json({ message: "Watch session does not match this viewer and video." });
  }

  const elapsed = db.prepare(`
    SELECT MAX(0, (julianday('now') - julianday(?)) * 86400) AS seconds
  `).get(session.updated_at).seconds;
  const remainingVideoTime = Math.max(0, video.duration_seconds - session.watched_seconds);
  const acceptedSeconds = Math.floor(Math.min(
    watchedSeconds,
    15,
    elapsed + 2,
    remainingVideoTime
  ));
  if (acceptedSeconds < 1) {
    return res.json({ tracked: false, watchedSeconds: session.watched_seconds });
  }

  const result = db.prepare(`
    UPDATE video_watch_sessions
    SET watched_seconds = watched_seconds + ?, updated_at = CURRENT_TIMESTAMP
    WHERE session_id = ? AND video_id = ? AND viewer_id IS ?
  `).run(acceptedSeconds, sessionId, videoId, req.userId);
  if (result.changes !== 1) {
    return res.status(409).json({ message: "Watch session could not be updated." });
  }
  res.json({
    tracked: true,
    watchedSeconds: session.watched_seconds + acceptedSeconds
  });
});

app.post("/api/videos/:id/like", authenticate, (req, res) => {
  const videoId = Number(req.params.id);
  if (!Number.isSafeInteger(videoId) || videoId < 1) {
    return res.status(400).json({ message: "Invalid video ID." });
  }
  const video = db.prepare(
    "SELECT id, user_id FROM videos WHERE id = ? AND status = 'approved' AND visibility = 'public'"
  ).get(videoId);
  if (!video) {
    return res.status(404).json({ message: "Video not found." });
  }
  const liked = db.transaction(() => {
    const existing = db.prepare(
      "SELECT 1 FROM video_likes WHERE video_id = ? AND user_id = ?"
    ).get(videoId, req.userId);
    if (existing) {
      db.prepare(
        "DELETE FROM video_likes WHERE video_id = ? AND user_id = ?"
      ).run(videoId, req.userId);
      return false;
    }
    db.prepare(
      "INSERT INTO video_likes (video_id, user_id) VALUES (?, ?)"
    ).run(videoId, req.userId);
    createNotification({
      recipientUserId: video.user_id,
      actorUserId: req.userId,
      type: "video_like",
      videoId,
      dedupeKey: `video-like:${videoId}:${req.userId}`
    });
    return true;
  }).immediate();
  const likes = db.prepare(
    "SELECT COUNT(*) AS count FROM video_likes WHERE video_id = ?"
  ).get(videoId);
  res.json({ liked, likes: likes.count });
});

app.post("/api/channels/:userId/subscribe", authenticate, (req, res) => {
  const channelUserId = Number(req.params.userId);
  if (!Number.isSafeInteger(channelUserId) || channelUserId < 1) {
    return res.status(400).json({ message: "Invalid channel ID." });
  }
  if (channelUserId === req.userId) {
    return res.status(400).json({ message: "You cannot subscribe to your own channel." });
  }
  const channel = db.prepare(
    "SELECT id FROM users WHERE id = ?"
  ).get(channelUserId);
  if (!channel) {
    return res.status(404).json({ message: "Channel not found." });
  }
  const subscribed = db.transaction(() => {
    const existing = db.prepare(
      "SELECT 1 FROM channel_subscriptions WHERE channel_user_id = ? AND subscriber_id = ?"
    ).get(channelUserId, req.userId);
    if (existing) {
      db.prepare(
        "DELETE FROM channel_subscriptions WHERE channel_user_id = ? AND subscriber_id = ?"
      ).run(channelUserId, req.userId);
      db.prepare(`
        INSERT INTO channel_subscription_events
          (channel_user_id, subscriber_id, action)
        VALUES (?, ?, 'unsubscribed')
      `).run(channelUserId, req.userId);
      return false;
    }
    db.prepare(
      "INSERT INTO channel_subscriptions (channel_user_id, subscriber_id) VALUES (?, ?)"
    ).run(channelUserId, req.userId);
    db.prepare(`
      INSERT INTO channel_subscription_events
        (channel_user_id, subscriber_id, action)
      VALUES (?, ?, 'subscribed')
    `).run(channelUserId, req.userId);
    createNotification({
      recipientUserId: channelUserId,
      actorUserId: req.userId,
      type: "new_subscriber",
      dedupeKey: `subscriber:${channelUserId}:${req.userId}`
    });
    return true;
  }).immediate();
  const subscribers = db.prepare(
    "SELECT COUNT(*) AS count FROM channel_subscriptions WHERE channel_user_id = ?"
  ).get(channelUserId);
  res.json({ subscribed, subscribers: subscribers.count });
});

function requireChannelOwner(req, res, next) {
  const channelUserId = Number(req.params.userId);
  if (!Number.isSafeInteger(channelUserId) || channelUserId < 1) {
    return res.status(400).json({ message: "Invalid channel ID." });
  }
  if (channelUserId !== req.userId) {
    return res.status(403).json({ message: "You can only manage your own channel." });
  }
  next();
}

app.get("/api/channels/:userId", authenticateOptional, (req, res) => {
  const channelUserId = Number(req.params.userId);
  if (!Number.isSafeInteger(channelUserId) || channelUserId < 1) {
    return res.status(400).json({ message: "Invalid channel ID." });
  }
  const profile = getChannelProfile(channelUserId, req.userId || null);
  if (!profile) {
    return res.status(404).json({ message: "Channel not found." });
  }
  res.json({ profile });
});

app.get("/api/channels/:userId/videos", authenticateOptional, (req, res) => {
  const channelUserId = Number(req.params.userId);
  if (!Number.isSafeInteger(channelUserId) || channelUserId < 1) {
    return res.status(400).json({ message: "Invalid channel ID." });
  }
  if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(channelUserId)) {
    return res.status(404).json({ message: "Channel not found." });
  }
  const visibility = db.prepare(`
    SELECT account_visibility FROM account_preferences WHERE user_id = ?
  `).get(channelUserId)?.account_visibility;
  if (visibility === "private" && req.userId !== channelUserId) {
    return res.status(404).json({ message: "Channel not found." });
  }

  const type = req.query.type === undefined ? "videos" : req.query.type;
  if (type !== "videos" && type !== "shorts") {
    return res.status(400).json({ message: "Invalid channel video type." });
  }
  const page = req.query.page === undefined ? 1 : Number(req.query.page);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
    return res.status(400).json({ message: "Invalid page number." });
  }
  const pageSize = 24;
  const uploadType = type === "shorts" ? "Short Video" : "Regular Video";
  const whereSql = `
    videos.user_id = ? AND videos.status = 'approved'
    AND videos.visibility = 'public' AND videos.upload_type = ?
  `;
  const total = db.prepare(`
    SELECT COUNT(*) AS count FROM videos WHERE ${whereSql}
  `).get(channelUserId, uploadType).count;
  const videos = db.prepare(`
    SELECT videos.id, videos.user_id, videos.title, videos.description,
           videos.category, videos.upload_type, videos.duration_seconds,
           videos.thumbnail_filename,
           videos.created_at,
           (SELECT COUNT(*) FROM video_views vv WHERE vv.video_id = videos.id) AS views,
           (SELECT COUNT(*) FROM video_likes vl WHERE vl.video_id = videos.id) AS likes,
           (SELECT COUNT(*) FROM video_comments vc WHERE vc.video_id = videos.id) AS comment_count,
           COALESCE(c.channel_name, u.name) AS channel_name,
           (SELECT COUNT(*) FROM channel_subscriptions cs
             WHERE cs.channel_user_id = videos.user_id) AS subscribers,
           CASE WHEN ? IS NOT NULL AND EXISTS (
             SELECT 1 FROM channel_subscriptions cs
             WHERE cs.channel_user_id = videos.user_id AND cs.subscriber_id = ?
           ) THEN 1 ELSE 0 END AS is_subscribed
    FROM videos
    JOIN users u ON u.id = videos.user_id
    LEFT JOIN channels c ON c.user_id = videos.user_id
    WHERE ${whereSql}
    ORDER BY videos.created_at DESC, videos.id DESC
    LIMIT ? OFFSET ?
  `).all(
    req.userId || null,
    req.userId || null,
    channelUserId,
    uploadType,
    pageSize,
    (page - 1) * pageSize
  );
  res.json({
    videos,
    type,
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize)
  });
});

app.put(
  "/api/channels/:userId/profile",
  authenticate,
  requireChannelOwner,
  (req, res) => {
    const body = req.body;
    const allowedKeys = new Set(["channelName", "description", "socialLinks"]);
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some((key) => !allowedKeys.has(key))
    ) {
      return res.status(400).json({ message: "Invalid channel profile." });
    }

    const owner = db.prepare(`
      SELECT u.name, c.channel_name, c.description, c.social_links_json
      FROM users u
      LEFT JOIN channels c ON c.user_id = u.id
      WHERE u.id = ?
    `).get(req.userId);
    if (!owner) {
      return res.status(404).json({ message: "Channel not found." });
    }

    const channelName = body.channelName === undefined
      ? owner.channel_name || `${owner.name}'s Channel`
      : typeof body.channelName === "string"
      ? body.channelName.trim()
      : null;
    if (!channelName || channelName.length < 2 || channelName.length > 80) {
      return res.status(400).json({ message: "Channel name must be 2 to 80 characters." });
    }
    const description = body.description === undefined
      ? owner.description || ""
      : typeof body.description === "string"
      ? body.description.trim()
      : null;
    if (description === null || description.length > 2000) {
      return res.status(400).json({ message: "Description must be 2,000 characters or fewer." });
    }
    let socialLinks;
    if (body.socialLinks === undefined) {
      socialLinks = JSON.parse(owner.social_links_json || "{}");
    } else {
      socialLinks = validateSocialLinks(body.socialLinks);
      if (!socialLinks) {
        return res.status(400).json({ message: "Social links must be valid HTTP or HTTPS URLs." });
      }
    }

    db.prepare(`
      INSERT INTO channels (user_id, channel_name, description, social_links_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        channel_name = excluded.channel_name,
        description = excluded.description,
        social_links_json = excluded.social_links_json
    `).run(req.userId, channelName, description, JSON.stringify(socialLinks));
    res.json({ profile: getChannelProfile(req.userId, req.userId) });
  }
);

app.get("/api/channels/:userId/images/:kind", authenticateOptional, (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  const channelUserId = Number(req.params.userId);
  const column = channelImageColumns[req.params.kind];
  if (!Number.isSafeInteger(channelUserId) || channelUserId < 1 || !column) {
    return res.status(404).json({ message: "Channel image not found." });
  }
  const row = db.prepare(`SELECT ${column} AS filename FROM channels WHERE user_id = ?`)
    .get(channelUserId);
  const visibility = db.prepare(`
    SELECT account_visibility FROM account_preferences WHERE user_id = ?
  `).get(channelUserId)?.account_visibility;
  if (visibility === "private" && req.userId !== channelUserId) {
    return res.status(404).json({ message: "Channel image not found." });
  }
  const filename = row && row.filename;
  if (
    !filename ||
    (req.query.v !== undefined && req.query.v !== filename) ||
    path.basename(filename) !== filename ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp)$/.test(filename)
  ) {
    return res.status(404).json({ message: "Channel image not found." });
  }
  const contentType = filename.endsWith(".png")
    ? "image/png"
    : filename.endsWith(".webp")
    ? "image/webp"
    : "image/jpeg";
  res.set("X-Content-Type-Options", "nosniff");
  res.type(contentType).sendFile(path.join(channelAssetDir, filename), (error) => {
    if (error && !res.headersSent) next(error);
  });
});

app.post(
  "/api/channels/:userId/images/:kind",
  authenticate,
  requireChannelOwner,
  (req, res, next) => {
    const kind = req.params.kind;
    if (!channelImageColumns[kind]) {
      return res.status(400).json({ message: "Image type must be profile or banner." });
    }
    parseChannelImage(kind, req, res, next);
  },
  async (req, res, next) => {
    const kind = req.params.kind;
    if (!req.file) {
      return res.status(400).json({ message: "Choose an image to upload." });
    }
    const declaredType = channelImageTypes[req.file.mimetype];
    const actualFormat = detectChannelImageFormat(req.file.buffer);
    if (
      !declaredType ||
      actualFormat !== declaredType.format ||
      !isValidChannelImageSize(req.file.buffer, actualFormat, kind)
    ) {
      return res.status(400).json({ message: "Upload a valid PNG, JPEG or WebP image." });
    }

    const owner = db.prepare("SELECT name FROM users WHERE id = ?").get(req.userId);
    if (!owner) {
      return res.status(404).json({ message: "Channel not found." });
    }
    db.prepare(`
      INSERT OR IGNORE INTO channels (user_id, channel_name)
      VALUES (?, ?)
    `).run(req.userId, `${owner.name}'s Channel`);

    const extension = declaredType.extension;
    const filename = `${crypto.randomUUID()}.${extension}`;
    const imagePath = path.join(channelAssetDir, filename);
    try {
      await fs.promises.mkdir(channelAssetDir, { recursive: true });
      await fs.promises.writeFile(imagePath, req.file.buffer, {
        flag: "wx",
        mode: 0o644
      });
    } catch (error) {
      return next(error);
    }

    const column = channelImageColumns[kind];
    const previous = db.prepare(`SELECT ${column} AS filename FROM channels WHERE user_id = ?`)
      .get(req.userId).filename;
    db.prepare(`UPDATE channels SET ${column} = ? WHERE user_id = ?`)
      .run(filename, req.userId);

    if (
      previous &&
      path.basename(previous) === previous &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp)$/.test(previous)
    ) {
      try {
        await fs.promises.unlink(path.join(channelAssetDir, previous));
      } catch (error) {
        if (error.code !== "ENOENT") return next(error);
      }
    }

    res.json({ profile: getChannelProfile(req.userId, req.userId) });
  }
);

function getCommentVideo(videoId) {
  return db.prepare(`
    SELECT id, user_id
    FROM videos
    WHERE id = ? AND status = 'approved' AND visibility = 'public'
  `).get(videoId);
}

app.get("/api/videos/:id/comments", authenticateOptional, (req, res) => {
  const videoId = Number(req.params.id);
  if (!Number.isSafeInteger(videoId) || videoId < 1) {
    return res.status(400).json({ message: "Invalid video ID." });
  }
  const video = getCommentVideo(videoId);
  if (!video) {
    return res.status(404).json({ message: "Video not found." });
  }

  const sort = req.query.sort === "oldest" ? "ASC" : "DESC";
  const comments = db.prepare(`
    SELECT c.id, c.video_id, c.user_id, c.parent_comment_id, c.content,
           c.created_at, c.updated_at,
           u.name AS author_name, u.role AS author_role,
           (SELECT COUNT(*) FROM comment_likes WHERE comment_id = c.id) AS likes,
           EXISTS (
             SELECT 1 FROM comment_likes
             WHERE comment_id = c.id AND user_id = ?
           ) AS is_liked
    FROM video_comments c
    JOIN users u ON u.id = c.user_id
    WHERE c.video_id = ?
    ORDER BY c.created_at ${sort}, c.id ${sort}
  `).all(req.userId, videoId).map(comment => ({
    ...comment,
    can_edit: comment.user_id === req.userId,
    can_delete: comment.user_id === req.userId || req.userRole === "admin",
    can_reply:
      comment.parent_comment_id === null &&
      req.userRole === "creator" &&
      req.userId === video.user_id
  }));

  res.json({ comments, count: comments.length, sort: sort.toLowerCase() });
});

app.post("/api/videos/:id/comments", authenticate, (req, res) => {
  const videoId = Number(req.params.id);
  if (!Number.isSafeInteger(videoId) || videoId < 1) {
    return res.status(400).json({ message: "Invalid video ID." });
  }
  const video = getCommentVideo(videoId);
  if (!video) {
    return res.status(404).json({ message: "Video not found." });
  }

  const content = req.body?.content;
  if (typeof content !== "string" || content.trim().length < 1 || content.trim().length > 1000) {
    return res.status(400).json({
      message: "Comment must contain between 1 and 1000 characters."
    });
  }

  let parentCommentId = null;
  if (req.body.parentCommentId !== undefined && req.body.parentCommentId !== null) {
    parentCommentId = Number(req.body.parentCommentId);
    if (!Number.isSafeInteger(parentCommentId) || parentCommentId < 1) {
      return res.status(400).json({ message: "Invalid parent comment ID." });
    }

    const parent = db.prepare(`
      SELECT id, parent_comment_id, user_id
      FROM video_comments
      WHERE id = ? AND video_id = ?
    `).get(parentCommentId, videoId);
    if (!parent || parent.parent_comment_id !== null) {
      return res.status(404).json({ message: "Comment not found." });
    }
    if (req.userRole !== "creator" || req.userId !== video.user_id) {
      return res.status(403).json({
        message: "Only this video's creator can reply to comments."
      });
    }
  }

  const result = db.transaction(() => {
    const inserted = db.prepare(`
      INSERT INTO video_comments (video_id, user_id, parent_comment_id, content)
      VALUES (?, ?, ?, ?)
    `).run(videoId, req.userId, parentCommentId, content.trim());
    const commentId = Number(inserted.lastInsertRowid);
    const recipientUserId = parentCommentId === null
      ? video.user_id
      : db.prepare("SELECT user_id FROM video_comments WHERE id = ?")
        .get(parentCommentId).user_id;
    createNotification({
      recipientUserId,
      actorUserId: req.userId,
      type: parentCommentId === null ? "new_comment" : "comment_reply",
      videoId,
      commentId,
      dedupeKey: `${parentCommentId === null ? "comment" : "comment-reply"}:${commentId}`
    });
    return commentId;
  }).immediate();

  res.status(201).json({
    message: parentCommentId === null ? "Comment posted." : "Creator reply posted.",
    commentId: result
  });
});

app.put("/api/comments/:id", authenticate, (req, res) => {
  const commentId = Number(req.params.id);
  if (!Number.isSafeInteger(commentId) || commentId < 1) {
    return res.status(400).json({ message: "Invalid comment ID." });
  }
  const comment = db.prepare(`
    SELECT c.id, c.user_id, c.video_id
    FROM video_comments c
    JOIN videos v ON v.id = c.video_id
    WHERE c.id = ? AND v.status = 'approved' AND v.visibility = 'public'
  `).get(commentId);
  if (!comment) {
    return res.status(404).json({ message: "Comment not found." });
  }
  if (comment.user_id !== req.userId) {
    return res.status(403).json({ message: "You can only edit your own comments." });
  }

  const content = req.body?.content;
  if (typeof content !== "string" || content.trim().length < 1 || content.trim().length > 1000) {
    return res.status(400).json({
      message: "Comment must contain between 1 and 1000 characters."
    });
  }
  db.prepare(`
    UPDATE video_comments
    SET content = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND user_id = ?
  `).run(content.trim(), commentId, req.userId);
  res.json({ message: "Comment updated." });
});

app.delete("/api/comments/:id", authenticate, (req, res) => {
  const commentId = Number(req.params.id);
  if (!Number.isSafeInteger(commentId) || commentId < 1) {
    return res.status(400).json({ message: "Invalid comment ID." });
  }
  const comment = db.prepare(
    "SELECT id, user_id FROM video_comments WHERE id = ?"
  ).get(commentId);
  if (!comment) {
    return res.status(404).json({ message: "Comment not found." });
  }
  if (comment.user_id !== req.userId && req.userRole !== "admin") {
    return res.status(403).json({
      message: "You can only delete your own comments."
    });
  }
  db.prepare("DELETE FROM video_comments WHERE id = ?").run(commentId);
  res.json({ message: "Comment removed.", commentId });
});

app.post("/api/comments/:id/like", authenticate, (req, res) => {
  const commentId = Number(req.params.id);
  if (!Number.isSafeInteger(commentId) || commentId < 1) {
    return res.status(400).json({ message: "Invalid comment ID." });
  }
  const comment = db.prepare(`
    SELECT c.id, c.user_id, c.video_id
    FROM video_comments c
    JOIN videos v ON v.id = c.video_id
    WHERE c.id = ? AND v.status = 'approved' AND v.visibility = 'public'
  `).get(commentId);
  if (!comment) {
    return res.status(404).json({ message: "Comment not found." });
  }

  const liked = db.transaction(() => {
    const existing = db.prepare(
      "SELECT 1 FROM comment_likes WHERE comment_id = ? AND user_id = ?"
    ).get(commentId, req.userId);
    if (existing) {
      db.prepare(
        "DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?"
      ).run(commentId, req.userId);
      return false;
    }
    db.prepare(
      "INSERT INTO comment_likes (comment_id, user_id) VALUES (?, ?)"
    ).run(commentId, req.userId);
    createNotification({
      recipientUserId: comment.user_id,
      actorUserId: req.userId,
      type: "comment_like",
      videoId: comment.video_id,
      commentId,
      dedupeKey: `comment-like:${commentId}:${req.userId}`
    });
    return true;
  }).immediate();
  const likes = db.prepare(
    "SELECT COUNT(*) AS count FROM comment_likes WHERE comment_id = ?"
  ).get(commentId);
  res.json({ liked, likes: likes.count });
});

app.get("/api/notifications", authenticate, (req, res) => {
  const parsedLimit = Number(req.query.limit);
  const limit = Number.isSafeInteger(parsedLimit) && parsedLimit > 0
    ? Math.min(parsedLimit, 50)
    : 25;
  const notifications = db.prepare(`
    SELECT n.id, n.type, n.video_id, n.comment_id, n.is_read, n.created_at,
           n.actor_user_id, COALESCE(actor.name, 'Former user') AS actor_name,
           v.title AS video_title,
           c.content AS comment_content
    FROM notifications n
    LEFT JOIN users actor ON actor.id = n.actor_user_id
    LEFT JOIN videos v ON v.id = n.video_id
    LEFT JOIN video_comments c ON c.id = n.comment_id
    WHERE n.recipient_user_id = ?
    ORDER BY n.created_at DESC, n.id DESC
    LIMIT ?
  `).all(req.userId, limit);
  const unreadCount = db.prepare(`
    SELECT COUNT(*) AS count
    FROM notifications
    WHERE recipient_user_id = ? AND is_read = 0
  `).get(req.userId);

  res.json({ notifications, unreadCount: unreadCount.count });
});

app.patch("/api/notifications/:id/read", authenticate, (req, res) => {
  const notificationId = Number(req.params.id);
  if (!Number.isSafeInteger(notificationId) || notificationId < 1) {
    return res.status(400).json({ message: "Invalid notification ID." });
  }
  const notification = db.prepare(`
    SELECT id, is_read
    FROM notifications
    WHERE id = ? AND recipient_user_id = ?
  `).get(notificationId, req.userId);
  if (!notification) {
    return res.status(404).json({ message: "Notification not found." });
  }
  if (!notification.is_read) {
    db.prepare(`
      UPDATE notifications SET is_read = 1
      WHERE id = ? AND recipient_user_id = ? AND is_read = 0
    `).run(notificationId, req.userId);
  }
  const unreadCount = db.prepare(`
    SELECT COUNT(*) AS count
    FROM notifications
    WHERE recipient_user_id = ? AND is_read = 0
  `).get(req.userId);
  res.json({ message: "Notification marked as read.", unreadCount: unreadCount.count });
});

app.post("/api/notifications/mark-all-read", authenticate, (req, res) => {
  const result = db.prepare(`
    UPDATE notifications SET is_read = 1
    WHERE recipient_user_id = ? AND is_read = 0
  `).run(req.userId);
  res.json({
    message: "All notifications marked as read.",
    updatedCount: result.changes,
    unreadCount: 0
  });
});

app.get("/api/admin/videos/pending", authenticate, requireAdmin, (req, res) => {
  const videos = db.prepare(`
    SELECT v.id, v.user_id, v.title, v.description, v.category,
           v.upload_type, v.visibility, v.created_at,
           u.name AS creator_name, u.email AS creator_email,
           c.channel_name
    FROM videos v
    JOIN users u ON u.id = v.user_id
    LEFT JOIN channels c ON c.user_id = v.user_id
    WHERE v.status = 'pending'
    ORDER BY v.created_at ASC, v.id ASC
  `).all();

  res.json({ videos });
});

app.get("/api/admin/videos", authenticate, requireAdmin, (req, res) => {
  const videos = db.prepare(`
    SELECT v.id, v.user_id, v.title, v.description, v.category,
           v.upload_type, v.visibility, v.status, v.rejection_reason,
           v.created_at,
           u.name AS creator_name, u.email AS creator_email,
           c.channel_name,
           (SELECT COUNT(*) FROM video_views WHERE video_id = v.id) AS views,
           (SELECT COUNT(*) FROM video_likes WHERE video_id = v.id) AS likes
    FROM videos v
    JOIN users u ON u.id = v.user_id
    LEFT JOIN channels c ON c.user_id = v.user_id
    ORDER BY v.created_at DESC, v.id DESC
  `).all();

  res.json({ videos });
});

app.get("/api/admin/users", authenticate, requireAdmin, (req, res) => {
  const users = db.prepare(`
    SELECT id, name AS username, email, role, status, created_at
    FROM users
    ORDER BY id ASC
  `).all();

  res.json({ users });
});

function getAdminUserId(req, res) {
  const userId = Number(req.params.id);
  if (!Number.isSafeInteger(userId) || userId < 1) {
    res.status(400).json({ message: "Invalid user ID." });
    return null;
  }
  return userId;
}

function updateAdminUserStatus(req, res, status) {
  const userId = getAdminUserId(req, res);
  if (userId === null) {
    return;
  }

  const result = db.transaction(() => {
    const user = db.prepare(
      "SELECT id, role, status FROM users WHERE id = ?"
    ).get(userId);

    if (!user) {
      return { httpStatus: 404, message: "User not found." };
    }
    if (status === "suspended" && user.role === "admin") {
      return {
        httpStatus: 409,
        message: "Administrator accounts cannot be suspended."
      };
    }
    if (user.status === status) {
      return { httpStatus: 200, message: "Account status is unchanged." };
    }

    db.prepare(
      "UPDATE users SET status = ? WHERE id = ?"
    ).run(status, userId);

    return {
      httpStatus: 200,
      message: status === "suspended"
        ? "Account suspended."
        : "Account reactivated."
    };
  }).immediate();

  res.status(result.httpStatus).json({ message: result.message });
}

app.post(
  "/api/admin/users/:id/suspend",
  authenticate,
  requireAdmin,
  (req, res) => updateAdminUserStatus(req, res, "suspended")
);

app.post(
  "/api/admin/users/:id/reactivate",
  authenticate,
  requireAdmin,
  (req, res) => updateAdminUserStatus(req, res, "active")
);

function getReviewVideoId(req, res) {
  const videoId = Number(req.params.id);
  if (!Number.isSafeInteger(videoId) || videoId < 1) {
    res.status(400).json({ message: "Invalid video ID." });
    return null;
  }
  return videoId;
}

function updatePendingVideo(req, res, status, rejectionReason = null) {
  const videoId = getReviewVideoId(req, res);
  if (videoId === null) {
    return;
  }

  const result = db.prepare(`
    UPDATE videos
    SET status = ?, rejection_reason = ?
    WHERE id = ? AND status = 'pending'
  `).run(status, rejectionReason, videoId);

  if (result.changes === 0) {
    const video = db.prepare(
      "SELECT id FROM videos WHERE id = ?"
    ).get(videoId);

    return res.status(video ? 409 : 404).json({
      message: video
        ? "This video has already been reviewed."
        : "Video not found."
    });
  }

  res.json({
    message: status === "approved" ? "Video approved." : "Video rejected.",
    videoId,
    status,
    rejectionReason
  });
}

app.post(
  "/api/admin/videos/:id/approve",
  authenticate,
  requireAdmin,
  (req, res) => updatePendingVideo(req, res, "approved")
);

app.post(
  "/api/admin/videos/:id/reject",
  authenticate,
  requireAdmin,
  (req, res) => {
    const reason = req.body?.reason;
    if (
      typeof reason !== "string" ||
      reason.trim().length < 3 ||
      reason.trim().length > 500
    ) {
      return res.status(400).json({
        message: "A rejection reason between 3 and 500 characters is required."
      });
    }

    updatePendingVideo(req, res, "rejected", reason.trim());
  }
);

function isSafeVideoFilename(filename) {
  return (
    typeof filename === "string" &&
    path.basename(filename) === filename &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(mp4|webm|ogv|mov)$/.test(filename)
  );
}

function sendVideoFile(video, res, next) {
  if (!isSafeVideoFilename(video.filename)) {
    return res.status(404).json({ message: "Video not found." });
  }

  res.sendFile(video.filename, { root: uploadDir }, error => {
    if (error) {
      next(error);
    }
  });
}

app.get("/api/videos/unlisted/:shareToken/stream", (req, res, next) => {
  const video = db.prepare(`
    SELECT filename FROM videos
    WHERE share_token = ?
      AND visibility = 'unlisted'
      AND status = 'approved'
  `).get(req.params.shareToken);

  if (!video) {
    return res.status(404).json({ message: "Video not found." });
  }

  sendVideoFile(video, res, next);
});

app.get("/api/videos/:id/stream", authenticateOptional, (req, res, next) => {
  const videoId = Number(req.params.id);
  if (!Number.isSafeInteger(videoId) || videoId < 1) {
    return res.status(400).json({ message: "Invalid video ID." });
  }

  const video = db.prepare(`
    SELECT id, user_id, filename, visibility, status
    FROM videos
    WHERE id = ?
  `).get(videoId);

  if (!video) {
    return res.status(404).json({ message: "Video not found." });
  }

  const isApprovedPublic =
    video.status === "approved" && video.visibility === "public";
  const isOwner = req.userId === video.user_id;
  const isAdmin = req.userRole === "admin";

  if (!isApprovedPublic && !isOwner && !isAdmin) {
    return res.status(404).json({ message: "Video not found." });
  }

  sendVideoFile(video, res, next);
});

const videoThumbnailDir = path.join(uploadDir, "video-thumbnails");

app.post("/api/videos/:id/thumbnail", authenticate, (req, res) => {
  thumbnailUpload(req, res, async (uploadError) => {
    if (uploadError) {
      return res.status(uploadError.code === "LIMIT_FILE_SIZE" ? 413 : 400)
        .json({ message: "Invalid thumbnail upload." });
    }

    let savedPath = null;

    try {
      const videoId = Number(req.params.id);

      if (!Number.isSafeInteger(videoId) || videoId < 1) {
        return res.status(400).json({ message: "Invalid video ID." });
      }

      if (!req.file || !Buffer.isBuffer(req.file.buffer)) {
        return res.status(400).json({ message: "Thumbnail file is required." });
      }

      const video = db.prepare(
        "SELECT id, user_id, thumbnail_filename FROM videos WHERE id = ?"
      ).get(videoId);

      if (!video || video.user_id !== req.userId) {
        return res.status(404).json({ message: "Video not found." });
      }

      const format = detectChannelImageFormat(req.file.buffer);
      const mimeFormats = {
        "image/jpeg": "jpeg",
        "image/png": "png",
        "image/webp": "webp"
      };

      if (
        !format ||
        mimeFormats[req.file.mimetype] !== format ||
        !isValidChannelImageSize(req.file.buffer, format, "profile")
      ) {
        return res.status(400).json({ message: "Invalid thumbnail image." });
      }

      await fs.promises.mkdir(videoThumbnailDir, { recursive: true });

      const extension = format === "jpeg" ? "jpg" : format;
      const filename = crypto.randomUUID() + "." + extension;
      savedPath = path.join(videoThumbnailDir, filename);

      await fs.promises.writeFile(savedPath, req.file.buffer, {
        flag: "wx",
        mode: 0o644
      });

      db.prepare(
        "UPDATE videos SET thumbnail_filename = ? WHERE id = ? AND user_id = ?"
      ).run(filename, videoId, req.userId);

      const oldFilename = video.thumbnail_filename;

      if (
        oldFilename &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(oldFilename)
      ) {
        await fs.promises.unlink(path.join(videoThumbnailDir, oldFilename)).catch(() => {});
      }

      res.status(200).json({ message: "Thumbnail uploaded successfully." });
    } catch (error) {
      if (savedPath) {
        await fs.promises.unlink(savedPath).catch(() => {});
      }

      console.error("Thumbnail upload error:", error);
      res.status(500).json({ message: "Thumbnail upload failed." });
    }
  });
});

app.get("/api/videos/:id/thumbnail", authenticateOptional, (req, res, next) => {
  const videoId = Number(req.params.id);

  if (!Number.isSafeInteger(videoId) || videoId < 1) {
    return res.status(400).json({ message: "Invalid video ID." });
  }

  const video = db.prepare(`
    SELECT id, user_id, visibility, status, thumbnail_filename
    FROM videos WHERE id = ?
  `).get(videoId);

  if (!video) return res.status(404).json({ message: "Thumbnail not found." });

  const isApprovedPublic =
    video.status === "approved" && video.visibility === "public";
  const isOwner = req.userId === video.user_id;
  const isAdmin = req.userRole === "admin";

  if (!isApprovedPublic && !isOwner && !isAdmin) {
    return res.status(404).json({ message: "Thumbnail not found." });
  }

  const filename = video.thumbnail_filename;
  if (
    !filename ||
    path.basename(filename) !== filename ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(filename)
  ) {
    return res.status(404).json({ message: "Thumbnail not found." });
  }

  const contentTypes = {
    jpg: "image/jpeg",
    png: "image/png",
    webp: "image/webp"
  };

  res.set("Cache-Control", "private, no-store");
  res.set("X-Content-Type-Options", "nosniff");
  res.type(contentTypes[path.extname(filename).slice(1)]);

  res.sendFile(filename, { root: videoThumbnailDir }, (error) => {
    if (error && !res.headersSent) next(error);
  });
});

app.get("/api/videos/unlisted/:shareToken/thumbnail", (req, res, next) => {
  const video = db.prepare(`
    SELECT thumbnail_filename
    FROM videos
    WHERE share_token = ? AND visibility = 'unlisted' AND status = 'approved'
  `).get(req.params.shareToken);

  if (!video || !video.thumbnail_filename) {
    return res.status(404).json({ message: "Thumbnail not found." });
  }

  const filename = video.thumbnail_filename;

  if (
    path.basename(filename) !== filename ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(filename)
  ) {
    return res.status(404).json({ message: "Thumbnail not found." });
  }

  const contentTypes = {
    jpg: "image/jpeg",
    png: "image/png",
    webp: "image/webp"
  };

  res.set("Cache-Control", "private, no-store");
  res.set("X-Content-Type-Options", "nosniff");
  res.type(contentTypes[path.extname(filename).slice(1)]);

  res.sendFile(filename, { root: videoThumbnailDir }, (error) => {
    if (error && !res.headersSent) next(error);
  });
});
app.use((req, res) => {
  res.status(404).json({ message: "API route not found." });
});

app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  const status =
    Number.isInteger(error.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;

  if (status >= 500) {
    console.error(error);
  }

  const message =
    status === 400
      ? "Invalid request body."
      : status === 413
      ? "Request body is too large."
      : status === 404
      ? "API route not found."
      : status < 500
      ? "Request could not be completed."
      : "Server error.";

  res.status(status).json({ message });
});

const port = Number(process.env.PORT || 4000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid TCP port number.");
}

app.listen(port, () => {
  console.log(`MyTube Backend running at http://localhost:${port}`);
});


