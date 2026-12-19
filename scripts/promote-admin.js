import Database from "better-sqlite3";
import fs from "fs";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const databasePath = fileURLToPath(new URL("../mytube.db", import.meta.url));
let target = null;

if (args.length === 2 && args[0] === "--user-id") {
  const userId = Number(args[1]);
  if (/^[1-9]\d*$/.test(args[1]) && Number.isSafeInteger(userId)) {
    target = { userId };
  }
} else if (args.length === 1 && !args[0].startsWith("--")) {
  const email = args[0].trim().toLowerCase();
  if (email) {
    target = { email };
  }
}

if (!target) {
  console.error(
    "Usage: npm run admin:promote -- --user-id <id>\n" +
    "   or: npm run admin:promote -- existing-user@example.com"
  );
  process.exitCode = 1;
} else if (!fs.existsSync(databasePath)) {
  console.error("The MyTube database was not found next to the app folder.");
  process.exitCode = 1;
} else {
  const db = new Database(databasePath);

  try {
    const userColumns = db.prepare("PRAGMA table_info(users)").all();
    if (!userColumns.some(column => column.name === "role")) {
      throw new Error("Run the MyTube backend once to apply the safe database migrations.");
    }

    const findUser = target.userId !== undefined
      ? db.prepare("SELECT id, role FROM users WHERE id = ?")
      : db.prepare("SELECT id, role FROM users WHERE email = ?");
    const selector = target.userId !== undefined ? target.userId : target.email;

    const promoteSelectedUser = db.transaction(() => {
      const user = findUser.get(selector);
      if (!user) {
        throw new Error("No existing account matches the selected identifier.");
      }

      const admins = db.prepare(
        "SELECT id FROM users WHERE role = 'admin'"
      ).all();

      if (user.role === "admin") {
        if (admins.length === 1 && admins[0].id === user.id) {
          return { alreadyOnlyAdmin: true };
        }
        throw new Error("Another administrator exists; no account was changed.");
      }

      if (user.role !== "creator") {
        throw new Error("The selected account is not a creator; no account was changed.");
      }
      if (admins.length !== 0) {
        throw new Error("An administrator already exists; no account was changed.");
      }

      const update = db.prepare(`
        UPDATE users
        SET role = 'admin'
        WHERE id = ? AND role = 'creator'
      `).run(user.id);

      if (update.changes !== 1) {
        throw new Error("The selected account could not be promoted.");
      }

      const adminsAfter = db.prepare(
        "SELECT id FROM users WHERE role = 'admin'"
      ).all();
      if (adminsAfter.length !== 1 || adminsAfter[0].id !== user.id) {
        throw new Error("Admin verification failed; the change was rolled back.");
      }

      return { alreadyOnlyAdmin: false };
    });

    const result = promoteSelectedUser.immediate();
    console.log(
      result.alreadyOnlyAdmin
        ? "The selected account is already the only administrator."
        : "Admin role granted to the selected existing account."
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
