# تشغيل نظام التقييم على TrueNAS

النظام فيه حاويتان (containers):

| الحاوية | الوظيفة |
|---|---|
| `evaluation-db` | قاعدة بيانات PostgreSQL 16 |
| `evaluation-app` | سيرفر Node.js يعرض صفحات HTML ويقدّم الـ API |

كل الصفحات تفتح من نفس العنوان، مثل `http://IP-TRUENAS:8080/shamiya.html`.

---

## 1) جهّز الـ Datasets في TrueNAS

من **Datasets** أنشئ:

```
tank/apps/evaluation/postgres   ← ملفات قاعدة البيانات
tank/apps/evaluation/app        ← ملف كلمات السر الأولية
```

(غيّر `tank` لاسم الـ pool عندك.)

## 2) انسخ المشروع إلى TrueNAS

من **System → Shell** في TrueNAS:

```sh
cd /mnt/tank/apps/evaluation
git clone -b feature/truenas-database https://github.com/faihdous/evaluation.git src
cd src
cp .env.example .env
```

## 3) عدّل ملف `.env`

```sh
nano .env
```

- `DB_PASSWORD`: ضع كلمة سر طويلة وعشوائية.
- `DB_PATH` و `APP_DATA_PATH`: تأكد أنها تطابق الـ datasets التي أنشأتها.
- `APP_PORT`: المنفذ الذي تفتح عليه الصفحات (الافتراضي 8080).

## 4) شغّل النظام

```sh
docker compose up -d --build
```

> في TrueNAS 24.10 (Electric Eel) وأحدث، Docker موجود مباشرة. التطبيق يظهر في **Apps** باسم `src`، أو بالاسم الذي تعطيه بالخيار `-p`.

تأكد أنه يعمل:

```sh
docker compose ps
curl http://localhost:8080/api/health     # لازم يرجّع {"ok":true}
```

## 5) كلمات السر الأولية

عند أول تشغيل، النظام ينشئ **20 مستخدم** تلقائياً:

| المستخدمون | الصلاحية |
|---|---|
| `shamiya1`, `shamiya2` | إدارة الشامية فقط |
| `alqasr1`, `alqasr2` | إدارة القصر فقط |
| `ishbilia1`, `ishbilia2` | إدارة إشبيلية فقط |
| `jaberalali1`, `jaberalali2` | إدارة جابر العلي فقط |
| `misayel1`, `misayel2` | إدارة المسايل فقط |
| `mishref1`, `mishref2` | إدارة ضاحية مبارك العبدالله فقط |
| `sabahalahmed1`, `sabahalahmed2` | إدارة صباح الأحمد فقط |
| `alkhairanmall1`, `alkhairanmall2` | إدارة مجمع الخيران فقط |
| `mutlaa1`, `mutlaa2` | إدارة المطلاع فقط |
| `general1`, `general2` | المدير العام: يشوف كل المراكز ويقدر يدخل إدارة أي مركز |

كلمات السر العشوائية محفوظة في:

```sh
cat /mnt/tank/apps/evaluation/app/initial-passwords.txt
```

وزّعها على المدراء، وبعدها **احذف الملف**. كل مدير يقدر يغيّر كلمة سره من زر **«تغيير كلمة السر»** في لوحة الإدارة.

### نسيان كلمة السر

```sh
docker exec -it evaluation-app node reset-password.js shamiya1
```

يطبع كلمة سر جديدة لهذا المستخدم.

## 6) الروابط

| الصفحة | الرابط |
|---|---|
| تقييم الشامية (للمراجعين) | `http://IP:8080/shamiya.html` |
| إدارة الشامية | `http://IP:8080/adminshamiya.html` |
| المدير العام | `http://IP:8080/admingeneral.html` |

ونفس الشي لباقي المراكز: `alqasr`, `ishbilia`, `jaberalali`, `misayel`, `mishref`, `sabahalahmed`, `alkhairanmall`, `mutlaa`.

## 7) النسخ الاحتياطي

- أسهل طريقة: **Snapshots** دورية على dataset `evaluation` من **Data Protection → Periodic Snapshot Tasks**.
- أو نسخة SQL يدوية:

```sh
docker exec evaluation-db pg_dump -U evaluation evaluation > backup-$(date +%F).sql
```

## 8) التحديث بعد تعديل الصفحات

```sh
cd /mnt/tank/apps/evaluation/src
git pull
docker compose up -d --build
```

البيانات ما تتأثر لأنها محفوظة في الـ datasets.

---

## ملاحظات مهمة

- **أرقام هواتف المراجعين بيانات شخصية.** لا تفتح المنفذ 8080 على الإنترنت مباشرة. لو تبي النظام يشتغل من برّا الشبكة، حطه خلف reverse proxy مع HTTPS (مثل Nginx Proxy Manager من Apps في TrueNAS)، وأضف `TRUST_PROXY=1` في قسم `environment` للحاوية `app`.
- **الحذف من لوحة الإدارة حذف ناعم:** التقييم أو الموظف يختفي من الصفحات لكنه يبقى في قاعدة البيانات، فتقدر ترجّعه لو انحذف بالغلط.
- **كل مركز له أسئلته الخاصة.** مدير المركز يضيف ويحذف أسئلة مركزه فقط، وما يأثر على المراكز الثانية. المدير العام يقدر يدخل إدارة أي مركز ويعدّل أسئلته. وعشان كل مركز ينقيّم على أسئلته هو، المقارنة بين المراكز في صفحة المدير العام تعتمد على النتيجة النهائية (ممتاز / جيد جدا / جيد / مقبول) مو على الأسئلة نفسها.
- **البيانات القديمة:** التقييمات المحفوظة في متصفحات الأجهزة (localStorage) ما تنتقل تلقائياً للقاعدة.

## هيكل قاعدة البيانات

```
centers          المراكز التسعة
employees        موظفين كل مركز
questions        أسئلة التقييم (كل سؤال مربوط بمركز واحد)
reviews          التقييمات: المراجع، الهاتف، الملاحظة، الموظف، المركز، التاريخ
review_answers   إجابة كل سؤال في كل تقييم (ممتاز / جيد جدا / جيد / مقبول)
admins           المستخدمين: center (مدير مركز) أو general (مدير عام)
```

التفاصيل الكاملة في `server/schema.sql`.
