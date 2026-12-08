// إعادة تعيين كلمة سر مستخدم من داخل الحاوية:
//   docker exec -it evaluation-app node reset-password.js shamiya1
// يطبع كلمة سر جديدة عشوائية
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { Pool } = require("pg");

const username = (process.argv[2] || "").toLowerCase();
if (!username) {
  console.error("الاستخدام: node reset-password.js <اسم المستخدم>");
  process.exit(1);
}
const pool = new Pool({
  host: process.env.DB_HOST || "db",
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || "evaluation",
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || "evaluation",
});
const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const pw = Array.from({ length: 10 }, () => chars[crypto.randomInt(chars.length)]).join("");

(async () => {
  const r = await pool.query("UPDATE admins SET password_hash = $1 WHERE username = $2", [await bcrypt.hash(pw, 10), username]);
  if (!r.rowCount) console.error("المستخدم غير موجود:", username);
  else console.log(`كلمة السر الجديدة للمستخدم ${username}: ${pw}`);
  await pool.end();
})();
