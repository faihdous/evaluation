// سيرفر نظام تقييم الموظفين: يعرض صفحات HTML ويوفر API لقاعدة البيانات
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const QRCode = require("qrcode");

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || "/data";
const PUBLIC_DIR = path.resolve(process.env.PUBLIC_DIR || path.join(__dirname, "public"));
const RATINGS = ["ممتاز", "جيد جدا", "جيد", "مقبول"];

const pool = new Pool({
  host: process.env.DB_HOST || "db",
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || "evaluation",
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || "evaluation",
});

// ---------- أدوات مساعدة ----------
function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function getJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  ensureDataDir();
  const f = path.join(DATA_DIR, "jwt_secret");
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString("hex"), { mode: 0o600 });
  return fs.readFileSync(f, "utf8").trim();
}
const JWT_SECRET = getJwtSecret();

function randomPassword(len = 10) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let s = "";
  for (let i = 0; i < len; i++) s += chars[crypto.randomInt(chars.length)];
  return s;
}

function cleanText(v, max) {
  return String(v ?? "").trim().slice(0, max);
}

// حد بسيط لعدد الطلبات لكل IP (يمنع تخمين كلمات السر وإغراق التقييمات)
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();
  return (req, res, next) => {
    const key = req.ip;
    const n = (hits.get(key) || 0) + 1;
    hits.set(key, n);
    if (n > max) return res.status(429).json({ error: "طلبات كثيرة، حاول بعد قليل" });
    next();
  };
}

// عدّاد محاولات الدخول الفاشلة لكل اسم مستخدم (يمنع تخمين كلمة سر حساب معيّن من أكثر من جهاز)
const LOGIN_FAIL_MAX = 10;
const loginFails = new Map();
setInterval(() => loginFails.clear(), 15 * 60_000).unref();

// رقم هاتف كويتي: 8 أرقام، ويقبل +965 أو 00965 والمسافات والأرقام العربية
function normalizeKuwaitPhone(v) {
  let s = String(v ?? "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[\s\-()]/g, "");
  s = s.replace(/^(\+965|00965)/, "");
  return /^[124569]\d{7}$/.test(s) ? s : null;
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- تهيئة القاعدة والمستخدمين ----------
async function initDatabase() {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query("SELECT 1");
      break;
    } catch (e) {
      if (attempt >= 30) throw e;
      console.log(`بانتظار قاعدة البيانات... (${attempt})`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  await pool.query(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));
  await seedAdmins();
  await copyQuestionsOnce();
  await importEmployeesOnce();
}

// إضافة موظفين لمركز مرة وحدة:
// ضع في مجلد البيانات ملف import-employees.json فيه {"center": "jaberalali", "names": ["..."]} وأعد تشغيل التطبيق.
// الأسماء الموجودة ما تتكرر، والملف ينحذف بعد التنفيذ. أي خطأ ينكتب في السجل وما يوقف الموقع.
async function importEmployeesOnce() {
  const f = path.join(DATA_DIR, "import-employees.json");
  if (!fs.existsSync(f)) return;
  const client = await pool.connect();
  try {
    const { center: slug, names } = JSON.parse(fs.readFileSync(f, "utf8"));
    const center = await getCenterBySlug(slug);
    if (!center) throw new Error(`المركز ${slug} غير موجود`);
    await client.query("BEGIN");
    let added = 0;
    for (const raw of names) {
      const name = cleanText(raw, 200);
      if (!name) continue;
      const r = await client.query(
        `INSERT INTO employees (center_id, name) VALUES ($1, $2)
         ON CONFLICT (center_id, name) DO UPDATE SET active = TRUE WHERE NOT employees.active`,
        [center.id, name]
      );
      added += r.rowCount;
    }
    await client.query("COMMIT");
    fs.unlinkSync(f);
    console.log(`import-employees: أضيف ${added} موظف إلى ${slug}`);
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("import-employees:", e.message);
  } finally {
    client.release();
  }
}

// نسخ أسئلة مركز لباقي المراكز مرة وحدة:
// ضع في مجلد البيانات ملف copy-questions.json فيه {"from": "shamiya"} وأعد تشغيل التطبيق.
// المراكز اللي عندها أسئلة ما تنلمس، والملف يتغير اسمه إلى .done بعد التنفيذ.
async function copyQuestionsOnce() {
  const f = path.join(DATA_DIR, "copy-questions.json");
  if (!fs.existsSync(f)) return;
  const { from } = JSON.parse(fs.readFileSync(f, "utf8"));
  const src = await getCenterBySlug(from);
  if (!src) throw new Error(`copy-questions: المركز ${from} غير موجود`);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO questions (center_id, text, sort_order)
       SELECT c.id, q.text, q.sort_order
       FROM centers c
       JOIN questions q ON q.center_id = $1 AND q.active
       WHERE c.id <> $1
         AND NOT EXISTS (SELECT 1 FROM questions x WHERE x.center_id = c.id AND x.active)
       RETURNING center_id`,
      [src.id]
    );
    await client.query("COMMIT");
    console.log(`copy-questions: نسخ ${rows.length} سؤال من ${from} إلى ${new Set(rows.map((r) => r.center_id)).size} مركز`);
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  fs.renameSync(f, f + ".done");
}

// ينشئ مستخدمين لكل مركز ومديرين عامين حسب قائمة USERS تحت
// كلمات السر الأولية عشوائية وتنكتب في ملف initial-passwords.txt داخل مجلد البيانات،
// وبعدها المدير العام يغيّرها من صفحة users.html
// أسماء المستخدمين: [مركز (slug), المستخدم الأول, المستخدم الثاني]، والمركز null = المدير العام
const USERS = [
  [null,            "gm",          "agm"],
  ["shamiya",       "mshamiya",    "amshamiya"],
  ["mutlaa",        "mmutlaa",     "ammutlaa"],
  ["alqasr",        "malqasr",     "amalqasr"],
  ["misayel",       "mmisayel",    "ammisayel"],
  ["jaberalali",    "mjaberalali", "amjaberalali"],
  ["ishbilia",      "mishbilia",   "amishbilia"],
  ["sabahalahmed",  "msubah",      "amsubah"],
  ["mishref",       "mmishref",    "ammishref"],
  ["alkhairanmall", "mkhairan",    "amkhairan"],
];

async function seedAdmins() {
  const { rows: centers } = await pool.query("SELECT id, slug, name FROM centers ORDER BY id");
  const bySlug = new Map(centers.map((c) => [c.slug, c]));
  const wanted = [];
  for (const [slug, ...names] of USERS) {
    const c = slug ? bySlug.get(slug) : null;
    if (slug && !c) throw new Error(`مركز غير موجود: ${slug}`);
    for (const username of names) {
      wanted.push(c
        ? { username, role: "center", centerId: c.id, label: c.name }
        : { username, role: "general", centerId: null, label: "المدير العام" });
    }
  }

  const created = [];
  for (const u of wanted) {
    const exists = await pool.query("SELECT 1 FROM admins WHERE username = $1", [u.username]);
    if (exists.rowCount) continue;
    const pw = randomPassword();
    await pool.query(
      "INSERT INTO admins (username, password_hash, role, center_id) VALUES ($1, $2, $3, $4)",
      [u.username, await bcrypt.hash(pw, 10), u.role, u.centerId]
    );
    created.push(`${u.username}\t${pw}\t${u.label}`);
  }
  if (created.length) {
    ensureDataDir();
    const f = path.join(DATA_DIR, "initial-passwords.txt");
    fs.appendFileSync(f, `# ${new Date().toISOString()}\n# اسم المستخدم\tكلمة السر\tالجهة\n${created.join("\n")}\n\n`, { mode: 0o600 });
    console.log(`تم إنشاء ${created.length} مستخدم. كلمات السر في: ${f}`);
  }
}

// ---------- قراءة البيانات بنفس شكل الموقع القديم ----------
async function getCenterBySlug(slug) {
  const { rows } = await pool.query("SELECT id, slug, name FROM centers WHERE slug = $1", [slug]);
  return rows[0] || null;
}

// أسئلة مركز واحد، أو أسئلة كل المراكز (null) للمدير العام
async function getQuestions(centerId) {
  const { rows } = await pool.query(
    `SELECT id, text FROM questions
      WHERE active AND ($1::int IS NULL OR center_id = $1)
      ORDER BY center_id, sort_order, created_at`,
    [centerId]
  );
  return rows;
}

async function getEmployeeNames(centerId) {
  const { rows } = await pool.query(
    "SELECT name FROM employees WHERE center_id = $1 AND active ORDER BY created_at, id",
    [centerId]
  );
  return rows.map((r) => r.name);
}

// يرجع التقييمات بنفس شكل JSON الذي كانت تستخدمه الصفحات
async function getReviews(centerId /* null = كل المراكز */) {
  const { rows } = await pool.query(
    `SELECT r.id, r.created_at, r.archived_at, c.name AS center, e.name AS employee_name,
            r.reviewer_name, r.reviewer_phone, r.comment,
            COALESCE(json_object_agg(a.question_id, a.rating) FILTER (WHERE a.question_id IS NOT NULL), '{}') AS answers
       FROM reviews r
       JOIN centers c   ON c.id = r.center_id
       JOIN employees e ON e.id = r.employee_id
       LEFT JOIN review_answers a ON a.review_id = r.id
      WHERE r.deleted_at IS NULL AND ($1::int IS NULL OR r.center_id = $1)
      GROUP BY r.id, c.name, e.name
      ORDER BY r.created_at DESC`,
    [centerId]
  );
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.created_at.toISOString(),
    archivedAt: r.archived_at ? r.archived_at.toISOString() : "",
    center: r.center,
    employeeName: r.employee_name,
    reviewerName: r.reviewer_name,
    reviewerPhone: r.reviewer_phone,
    comment: r.comment,
    questionAnswers: r.answers,
  }));
}

// ---------- الصلاحيات ----------
function requireAuth(req, res, next) {
  const m = /^Bearer (.+)$/.exec(req.get("authorization") || "");
  if (!m) return res.status(401).json({ error: "سجّل الدخول أولاً" });
  try {
    req.user = jwt.verify(m[1], JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "انتهت الجلسة، سجّل الدخول من جديد" });
  }
}

// مدير المركز يدخل على مركزه فقط، والمدير العام يدخل على كل المراكز
const requireCenterAccess = wrap(async (req, res, next) => {
  const center = await getCenterBySlug(req.params.slug);
  if (!center) return res.status(404).json({ error: "المركز غير موجود" });
  if (req.user.role !== "general" && req.user.centerId !== center.id) {
    return res.status(403).json({ error: "ليس لديك صلاحية على هذا المركز" });
  }
  req.center = center;
  next();
});

function requireGeneral(req, res, next) {
  if (req.user.role !== "general") return res.status(403).json({ error: "هذه الصفحة للمدير العام فقط" });
  next();
}

// ---------- التطبيق ----------
const app = express();
// نثق بعنوان X-Forwarded-For فقط إذا جاء الطلب من شبكة داخلية (مثل Tailscale أو Docker)،
// عشان حد المحاولات يحسب عنوان المستخدم الحقيقي وما ينخدع بعنوان مزوّر
app.set("trust proxy", process.env.TRUST_PROXY === "0" ? false : "loopback, linklocal, uniquelocal");
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Referrer-Policy", "same-origin");
  res.set("X-Frame-Options", "DENY");
  if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
  next();
});

app.get("/api/health", wrap(async (req, res) => {
  await pool.query("SELECT 1");
  res.json({ ok: true });
}));

// ---- صفحة التقييم (عامة، بدون تسجيل دخول) ----
app.get("/api/centers/:slug/form", wrap(async (req, res) => {
  const center = await getCenterBySlug(req.params.slug);
  if (!center) return res.status(404).json({ error: "المركز غير موجود" });
  res.json({
    center: center.name,
    employees: await getEmployeeNames(center.id),
    questions: await getQuestions(center.id),
  });
}));

// حدّين: 5 تقييمات في الدقيقة و30 في الساعة من نفس الجهاز
const reviewRateMinute = rateLimit({ windowMs: 60_000, max: 5 });
const reviewRateHour = rateLimit({ windowMs: 60 * 60_000, max: 30 });

app.post("/api/centers/:slug/reviews", reviewRateMinute, reviewRateHour, wrap(async (req, res) => {
  const center = await getCenterBySlug(req.params.slug);
  if (!center) return res.status(404).json({ error: "المركز غير موجود" });

  const employeeName = cleanText(req.body.employeeName, 200);
  const reviewerName = cleanText(req.body.reviewerName, 100);
  const comment = cleanText(req.body.comment, 1000);
  const answers = req.body.questionAnswers || {};
  if (!employeeName || !reviewerName || !String(req.body.reviewerPhone ?? "").trim()) {
    return res.status(400).json({ error: "البيانات ناقصة" });
  }
  const reviewerPhone = normalizeKuwaitPhone(req.body.reviewerPhone);
  if (!reviewerPhone) {
    return res.status(400).json({ error: "رقم الهاتف غير صحيح. اكتب رقم كويتي من 8 أرقام" });
  }

  const emp = await pool.query(
    "SELECT id FROM employees WHERE center_id = $1 AND name = $2 AND active",
    [center.id, employeeName]
  );
  if (!emp.rowCount) return res.status(400).json({ error: "الموظف غير موجود في هذا المركز" });

  const qs = await getQuestions(center.id);
  if (!qs.length) return res.status(400).json({ error: "لا توجد أسئلة حالياً" });
  for (const q of qs) {
    if (!RATINGS.includes(answers[q.id])) {
      return res.status(400).json({ error: `الرجاء الإجابة على سؤال: ${q.text}` });
    }
  }

  // نفس الرقم ما يقيّم نفس الموظف أكثر من مرة خلال 24 ساعة، ولا أكثر من 5 تقييمات في اليوم
  const recent = await pool.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE employee_id = $2)::int AS same_emp
       FROM reviews
      WHERE reviewer_phone = $1 AND deleted_at IS NULL AND created_at > now() - interval '24 hours'`,
    [reviewerPhone, emp.rows[0].id]
  );
  if (recent.rows[0].same_emp > 0) {
    return res.status(409).json({ error: "سبق وقيّمت هذا الموظف اليوم. شكراً لك" });
  }
  if (recent.rows[0].total >= 5) {
    return res.status(429).json({ error: "وصلت للحد اليومي للتقييمات من هذا الرقم" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO reviews (center_id, employee_id, reviewer_name, reviewer_phone, comment)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`,
      [center.id, emp.rows[0].id, reviewerName, reviewerPhone, comment]
    );
    for (const q of qs) {
      await client.query(
        "INSERT INTO review_answers (review_id, question_id, rating) VALUES ($1, $2, $3)",
        [rows[0].id, q.id, answers[q.id]]
      );
    }
    await client.query("COMMIT");
    res.status(201).json({ id: rows[0].id, createdAt: rows[0].created_at.toISOString() });
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}));

// ---- تسجيل الدخول ----
app.post("/api/login", rateLimit({ windowMs: 15 * 60_000, max: 20 }), wrap(async (req, res) => {
  const username = cleanText(req.body.username, 100).toLowerCase();
  const password = String(req.body.password ?? "").slice(0, 200);
  if ((loginFails.get(username) || 0) >= LOGIN_FAIL_MAX) {
    return res.status(429).json({ error: "محاولات دخول كثيرة لهذا المستخدم، حاول بعد 15 دقيقة" });
  }
  const { rows } = await pool.query(
    `SELECT a.id, a.username, a.password_hash, a.role, a.center_id, c.slug, c.name AS center_name
       FROM admins a LEFT JOIN centers c ON c.id = a.center_id WHERE a.username = $1`,
    [username]
  );
  const u = rows[0];
  if (!u || !(await bcrypt.compare(password, u.password_hash))) {
    loginFails.set(username, (loginFails.get(username) || 0) + 1);
    return res.status(401).json({ error: "اسم المستخدم أو كلمة السر غير صحيحة" });
  }
  loginFails.delete(username);
  const user = { id: u.id, username: u.username, role: u.role, centerId: u.center_id, centerSlug: u.slug, centerName: u.center_name };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: "12h" });
  res.json({ token, user });
}));

app.get("/api/me", requireAuth, (req, res) => res.json({ user: req.user }));

app.post("/api/change-password", requireAuth, rateLimit({ windowMs: 15 * 60_000, max: 10 }), wrap(async (req, res) => {
  const oldPassword = String(req.body.oldPassword ?? "");
  const newPassword = String(req.body.newPassword ?? "");
  if (newPassword.length < 8) return res.status(400).json({ error: "كلمة السر الجديدة لازم تكون 8 أحرف على الأقل" });
  const { rows } = await pool.query("SELECT password_hash FROM admins WHERE id = $1", [req.user.id]);
  if (!rows[0] || !(await bcrypt.compare(oldPassword, rows[0].password_hash))) {
    return res.status(401).json({ error: "كلمة السر الحالية غير صحيحة" });
  }
  await pool.query("UPDATE admins SET password_hash = $1 WHERE id = $2", [await bcrypt.hash(newPassword, 10), req.user.id]);
  res.json({ ok: true });
}));

// ---- إدارة المركز ----
const centerRoute = "/api/admin/centers/:slug";

app.get(centerRoute, requireAuth, requireCenterAccess, wrap(async (req, res) => {
  res.json({
    center: req.center.name,
    employees: await getEmployeeNames(req.center.id),
    questions: await getQuestions(req.center.id),
    reviews: await getReviews(req.center.id),
  });
}));

app.post(`${centerRoute}/employees`, requireAuth, requireCenterAccess, wrap(async (req, res) => {
  const name = cleanText(req.body.name, 200);
  if (!name) return res.status(400).json({ error: "اكتب اسم الموظف أولاً" });
  const { rows } = await pool.query(
    `INSERT INTO employees (center_id, name) VALUES ($1, $2)
     ON CONFLICT (center_id, name) DO UPDATE SET active = TRUE
     WHERE NOT employees.active
     RETURNING id`,
    [req.center.id, name]
  );
  if (!rows.length) return res.status(409).json({ error: "الاسم موجود مسبقاً" });
  res.status(201).json({ ok: true });
}));

app.delete(`${centerRoute}/employees`, requireAuth, requireCenterAccess, wrap(async (req, res) => {
  const name = req.query.name != null ? cleanText(req.query.name, 200) : null;
  if (name) {
    await pool.query("UPDATE employees SET active = FALSE WHERE center_id = $1 AND name = $2", [req.center.id, name]);
  } else {
    await pool.query("UPDATE employees SET active = FALSE WHERE center_id = $1", [req.center.id]);
  }
  res.json({ ok: true });
}));

app.delete(`${centerRoute}/reviews/:id`, requireAuth, requireCenterAccess, wrap(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: "رقم غير صحيح" });
  await pool.query(
    "UPDATE reviews SET deleted_at = now() WHERE id = $1 AND center_id = $2 AND deleted_at IS NULL",
    [req.params.id, req.center.id]
  );
  res.json({ ok: true });
}));

app.delete(`${centerRoute}/reviews`, requireAuth, requireCenterAccess, wrap(async (req, res) => {
  await pool.query("UPDATE reviews SET deleted_at = now() WHERE center_id = $1 AND deleted_at IS NULL", [req.center.id]);
  res.json({ ok: true });
}));

// ---- الأسئلة (كل مركز له أسئلته، والتعديل يأثر على المركز نفسه فقط) ----
app.post(`${centerRoute}/questions`, requireAuth, requireCenterAccess, wrap(async (req, res) => {
  const text = cleanText(req.body.text, 500);
  if (!text) return res.status(400).json({ error: "اكتب السؤال أولاً" });
  await pool.query(
    `INSERT INTO questions (center_id, text, sort_order)
     VALUES ($1, $2, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM questions WHERE center_id = $1))`,
    [req.center.id, text]
  );
  res.status(201).json({ ok: true });
}));

app.delete(`${centerRoute}/questions/:id`, requireAuth, requireCenterAccess, wrap(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: "رقم غير صحيح" });
  await pool.query(
    "UPDATE questions SET active = FALSE WHERE id = $1 AND center_id = $2",
    [req.params.id, req.center.id]
  );
  res.json({ ok: true });
}));

app.delete(`${centerRoute}/questions`, requireAuth, requireCenterAccess, wrap(async (req, res) => {
  await pool.query("UPDATE questions SET active = FALSE WHERE active AND center_id = $1", [req.center.id]);
  res.json({ ok: true });
}));

// ---- إدارة المستخدمين (المدير العام فقط) ----
app.get("/api/admin/users", requireAuth, requireGeneral, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT a.id, a.username, a.role, c.name AS center
       FROM admins a LEFT JOIN centers c ON c.id = a.center_id
      ORDER BY (a.role = 'general') DESC, c.id, a.id`
  );
  res.json({ users: rows.map((r) => ({ ...r, center: r.center || "المدير العام" })) });
}));

app.post("/api/admin/users/:id/password", requireAuth, requireGeneral, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const password = String(req.body.password ?? "");
  if (!Number.isInteger(id)) return res.status(400).json({ error: "رقم غير صحيح" });
  if (password.length < 8) return res.status(400).json({ error: "كلمة السر لازم تكون 8 أحرف على الأقل" });
  if (password.length > 200) return res.status(400).json({ error: "كلمة السر طويلة جداً" });
  const r = await pool.query("UPDATE admins SET password_hash = $1 WHERE id = $2", [await bcrypt.hash(password, 10), id]);
  if (!r.rowCount) return res.status(404).json({ error: "المستخدم غير موجود" });
  res.json({ ok: true });
}));

// ---- المدير العام ----
app.get("/api/admin/general", requireAuth, requireGeneral, wrap(async (req, res) => {
  const { rows } = await pool.query("SELECT name FROM centers ORDER BY id");
  res.json({
    centers: rows.map((r) => r.name),
    questions: await getQuestions(null),
    reviews: await getReviews(null),
  });
}));

// ---- أكواد QR لصفحات التقييم (المدير العام: كل المراكز، ومدير المركز: مركزه فقط) ----
// الرابط يُبنى من PUBLIC_URL إن وُجد، وإلا من عنوان الطلب نفسه (مثل رابط Tailscale)
function publicBaseUrl(req) {
  return (process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
}

app.get("/api/admin/qr", requireAuth, wrap(async (req, res) => {
  const general = req.user.role === "general";
  if (!general && !req.user.centerId) return res.status(403).json({ error: "ليس لديك صلاحية" });
  const { rows } = await pool.query(
    "SELECT slug, name FROM centers WHERE $1::int IS NULL OR id = $1 ORDER BY id",
    [general ? null : req.user.centerId]
  );
  const base = publicBaseUrl(req);
  const centers = [];
  for (const c of rows) {
    const url = `${base}/${c.slug}.html`;
    const svg = await QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
    centers.push({ slug: c.slug, name: c.name, url, svg });
  }
  res.json({ base, centers });
}));

app.use("/api", (req, res) => res.status(404).json({ error: "غير موجود" }));

// ---- الصفحات ----
// نعرض صفحات الموقع والشعار وapi.js فقط، مو باقي ملفات المشروع
const PUBLIC_FILE = /^\/([a-z]+\.html|logo\.png|qrbg\.webp|api\.js)$/;
app.get(/^\/[a-z]+(\.html)?$|^\/logo\.png$|^\/qrbg\.webp$|^\/api\.js$/,(req, res, next) => {
  const p = PUBLIC_FILE.test(req.path) ? req.path : `${req.path}.html`;
  const file = path.join(PUBLIC_DIR, p);
  if (!PUBLIC_FILE.test(p) || !fs.existsSync(file)) return next();
  res.set("Cache-Control", "no-cache");
  res.sendFile(file);
});
app.get("/", (req, res) => res.redirect("/admingeneral.html"));
app.use((req, res) => res.status(404).type("text/plain; charset=utf-8").send("غير موجود"));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "خطأ في السيرفر" });
});

if (require.main === module) {
  initDatabase()
    .then(() => app.listen(PORT, () => console.log(`السيرفر يعمل على المنفذ ${PORT}`)))
    .catch((e) => {
      console.error("فشل تشغيل السيرفر:", e);
      process.exit(1);
    });
}

module.exports = { app, pool, initDatabase };
