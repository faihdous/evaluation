-- قاعدة بيانات نظام تقييم الموظفين
-- يتم تشغيل هذا الملف تلقائياً عند تشغيل السيرفر (آمن للتكرار)

CREATE TABLE IF NOT EXISTS centers (
  id    SERIAL PRIMARY KEY,
  slug  TEXT NOT NULL UNIQUE,          -- مثل: shamiya (نفس اسم ملف الصفحة)
  name  TEXT NOT NULL UNIQUE           -- مثل: محافظة العاصمة (الشامية)
);

CREATE TABLE IF NOT EXISTS employees (
  id         SERIAL PRIMARY KEY,
  center_id  INT  NOT NULL REFERENCES centers(id),
  name       TEXT NOT NULL,
  active     BOOLEAN NOT NULL DEFAULT TRUE,  -- الحذف من الإدارة يخفي الموظف فقط ولا يمسح تقييماته
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (center_id, name)
);

-- كل مركز له أسئلته الخاصة، ولا يشوف أسئلة المراكز الثانية
CREATE TABLE IF NOT EXISTS questions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id  INT  NOT NULL REFERENCES centers(id),
  text       TEXT NOT NULL,
  sort_order INT  NOT NULL DEFAULT 0,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS questions_center_idx ON questions (center_id, sort_order);

CREATE TABLE IF NOT EXISTS reviews (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id      INT  NOT NULL REFERENCES centers(id),
  employee_id    INT  NOT NULL REFERENCES employees(id),
  reviewer_name  TEXT NOT NULL,
  reviewer_phone TEXT NOT NULL,
  comment        TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at    TIMESTAMPTZ,
  deleted_at     TIMESTAMPTZ              -- "حذف" من الإدارة = حذف ناعم، يبقى في القاعدة
);
CREATE INDEX IF NOT EXISTS reviews_center_idx ON reviews (center_id, created_at DESC);

CREATE TABLE IF NOT EXISTS review_answers (
  review_id   UUID NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id),
  rating      TEXT NOT NULL CHECK (rating IN ('ممتاز','جيد جدا','جيد','مقبول')),
  PRIMARY KEY (review_id, question_id)
);

-- المستخدمين: مديرين لكل مركز + مديرين عامين
CREATE TABLE IF NOT EXISTS admins (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('center','general')),
  center_id     INT REFERENCES centers(id),   -- فارغ للمدير العام
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((role = 'center' AND center_id IS NOT NULL) OR (role = 'general' AND center_id IS NULL))
);

INSERT INTO centers (slug, name) VALUES
  ('alqasr',        'محافظة الجهراء (القصر)'),
  ('ishbilia',      'محافظة الفروانية (إشبيلية)'),
  ('jaberalali',    'محافظة الأحمدي (جابر العلي)'),
  ('misayel',       'محافظة مبارك الكبير (المسايل)'),
  ('mishref',       'محافظة حولي (ضاحية مبارك العبدالله)'),
  ('sabahalahmed',  'محافظة الأحمدي (صباح الأحمد)'),
  ('shamiya',       'محافظة العاصمة (الشامية)'),
  ('alkhairanmall', 'محافظة الأحمدي (مجمع الخيران)'),
  ('mutlaa',        'محافظة الجهراء (المطلاع)')
ON CONFLICT (slug) DO NOTHING;
