# تشغيل نظام التقييم على TrueNAS

النظام فيه حاويتان (containers):

| الحاوية | الوظيفة |
|---|---|
| `evaluation-db` | قاعدة بيانات PostgreSQL 16 |
| `evaluation-app` | سيرفر Node.js يعرض صفحات HTML ويقدّم الـ API |

كل الصفحات تفتح من نفس العنوان، مثل `http://IP-TRUENAS:8080/shamiya.html`.

---

## التثبيت الحالي (جهاز TrueNAS `192.168.8.28`)

النظام مثبّت ويعمل. هذا القسم يوصف التثبيت الموجود، والأقسام بعده لتثبيت جديد من الصفر.

| الشي | المكان |
|---|---|
| الرابط العام (للمراجعين ومدراء المراكز) | https://evaluation.tail97d076.ts.net |
| الرابط الداخلي (نفس الشبكة) | http://192.168.8.28:8080 |
| التطبيق في TrueNAS | **Apps → evaluation** (Custom App) |
| ملف التطبيق (compose) | `/mnt/MOIDATA/evaluation/truenas-compose.yml` (نسخة منه في [`truenas/compose.yml`](truenas/compose.yml)) |
| كلمة سر قاعدة البيانات | `/mnt/MOIDATA/evaluation/db.env` |
| الكود (نسخة من فرع `main`) | `/mnt/MOIDATA/evaluation/src` |
| ملفات قاعدة البيانات | `/mnt/MOIDATA/evaluation/postgres` |

**بعد أي تعديل على GitHub**، من Shell في TrueNAS:

```sh
cd /mnt/MOIDATA/evaluation/src && git pull
midclt call -j app.redeploy evaluation
```

**نسخة احتياطية:** سوّ Snapshot دوري على dataset `MOIDATA/evaluation` من **Data Protection → Periodic Snapshot Tasks**.

### الرابط العام (Tailscale Funnel)

- حاوية `tailscale` داخل التطبيق تربط الموقع بحساب Tailscale وتفتح `https://evaluation.tail97d076.ts.net`.
- ما في أي منفذ مفتوح في الراوتر، وشهادة HTTPS تتجدد تلقائياً.
- سكربت التشغيل: `/mnt/MOIDATA/evaluation/tailscale/config/start.sh` (نسخة في [`truenas/tailscale-start.sh`](truenas/tailscale-start.sh)).
- حالة الاتصال محفوظة في `/mnt/MOIDATA/evaluation/tailscale/state`، والسجل في `boot.log` داخلها.
- في لوحة Tailscale، الجهاز `evaluation` عليه **Expiry disabled** عشان ما ينفصل بعد 180 يوم.

**إيقاف الرابط العام مؤقتاً:** من لوحة Tailscale → Machines → `evaluation` → Remove، أو أوقف التطبيق كله من Apps. الرابط الداخلي يبقى يشتغل طول ما التطبيق شغّال.

**لو انحذف الجهاز من Tailscale أو انمسح مجلد `state`:** التطبيق يطلع رابط موافقة جديد في `boot.log`:

```sh
grep -o "https://login.tailscale.com/a/[A-Za-z0-9]*" /mnt/MOIDATA/evaluation/tailscale/state/boot.log | tail -1
```

افتحه وأنت مسجّل في حساب Tailscale واضغط Connect.

**أكواد QR:** كل مركز يطبع كوده من تبويب «الباركود» في لوحته. لازم يفتحها من **الرابط العام**، عشان الكود يأشر على الرابط العام.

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
git clone https://github.com/faihdous/evaluation.git src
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

| الجهة | المستخدم الأول | المستخدم الثاني |
|---|---|---|
| المدير العام (كل المراكز + إدارة المستخدمين) | `gm` | `agm` |
| الشامية | `mshamiya` | `amshamiya` |
| المطلاع | `mmutlaa` | `ammutlaa` |
| القصر | `malqasr` | `amalqasr` |
| المسايل | `mmisayel` | `ammisayel` |
| جابر العلي | `mjaberalali` | `amjaberalali` |
| إشبيلية | `mishbilia` | `amishbilia` |
| صباح الأحمد | `msubah` | `amsubah` |
| ضاحية مبارك العبدالله (مشرف) | `mmishref` | `ammishref` |
| مجمع الخيران | `mkhairan` | `amkhairan` |

مدير المركز ومساعده يدخلون إدارة مركزهم فقط. المدير العام ومساعده يدخلون لوحة المدير العام وإدارة المستخدمين فقط، وما يدخلون إدارة المراكز.

### وضع كلمات السر

1. كل المستخدمين يبدون بكلمات سر عشوائية. تحتاج بس كلمة سر `gm`:

   ```sh
   grep "^gm" /mnt/tank/apps/evaluation/app/initial-passwords.txt
   ```

2. افتح `http://IP:8080/users.html` وادخل بـ `gm`. أو من لوحة المدير العام اضغط **«إدارة المستخدمين»**.
3. اكتب كلمة سر لكل مستخدم (8 أحرف على الأقل) واضغط **«حفظ»**، أو اكتبها كلها واضغط **«حفظ كل كلمات السر المكتوبة»**. لا تنسى تغيّر كلمة سر `gm` نفسه.
4. احذف ملف كلمات السر الأولية:

   ```sh
   rm /mnt/tank/apps/evaluation/app/initial-passwords.txt
   ```

كل مدير بعدها يقدر يغيّر كلمة سره من زر **«تغيير كلمة السر»** في لوحة الإدارة.

### نسيان كلمة السر

- **مدير مركز:** المدير العام يحط له كلمة سر جديدة من صفحة `users.html`.
- **المدير العام نفسه:** من Shell في TrueNAS:

  ```sh
  docker exec -it evaluation-app node reset-password.js gm
  ```

  يطبع كلمة سر جديدة لهذا المستخدم.

## 6) الروابط

| الصفحة | الرابط |
|---|---|
| تقييم الشامية (للمراجعين) | `http://IP:8080/shamiya.html` |
| إدارة الشامية | `http://IP:8080/adminshamiya.html` |
| المدير العام | `http://IP:8080/admingeneral.html` |
| إدارة المستخدمين (المدير العام) | `http://IP:8080/users.html` |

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
