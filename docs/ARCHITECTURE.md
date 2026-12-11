# بنية البرنامج (للمطوّر أو جلسة Claude جديدة)

> ما يفعله البرنامج وقراراته في `PROJECT.md`. هذا الملف يشرح **أين** يوجد كل شيء في الكود و**كيف** تضيف عليه دون كسر شيء.

## 1. التقنية باختصار

| الطبقة | التفصيل |
|---|---|
| الإطار | Next.js 16 (App Router، Server Components وServer Actions)، TypeScript، React 19، Tailwind. **إصدار Next.js أحدث من معلوماتك**: اقرأ `node_modules/next/dist/docs/` قبل استخدام واجهة لا تعرفها (`AGENTS.md`). |
| القاعدة | PostgreSQL 18 على Neon (فرانكفورت)، Drizzle ORM (`src/db/schema.ts`)، ومكتبة `postgres`. |
| الاستضافة | Vercel (fra1). البناء `scripts/vercel-build.ts`: يرحّل القاعدة (للإنتاج فقط) ثم `next build`. |
| Node | 22.x |
| المكتبات | قليلة ومعتمدة في `scripts/check-deps.mjs` (exceljs، jspdf، html-to-image، qrcode، web-push، nodemailer، zod، bcryptjs…). |

## 2. فصل الشركات (أهم ما يجب فهمه)

- **مخطط (schema) لكل شركة**: شركة الكمال في `public` (`HOME_SCHEMA`، رمز دخولها `home`)، وكل شركة مشتركة في `t_<رمز>`، وجداول المنصة (الشركات، أسماء الدخول، روابط المشاركة، سجل الأخطاء، الإعدادات) في `platform`. القائمة الحالية: `select code, schema_name from platform.tenants`.
- `src/db/tenant.ts`: كل استعلام عبر `db` يُنفَّذ داخل معاملة تضبط `search_path` على مخطط الشركة الحالية (من الجلسة عبر `AsyncLocalStorage`). لذلك **استخدم `db` دائماً**؛ `baseSql` لجداول `platform` فقط في الملفات المراجعة (Semgrep يوقف أي استخدام جديد).
- **الترحيلات**: `scripts/migrate.ts` يطبّق `drizzle/*.sql` على `public`، ثم `migrateAllTenants` يطبّق الملفات نفسها على كل `t_*` باستبدال `"public".` باسم المخطط، ويسجل ما طُبّق في `<schema>.__migrations`. لذا: لا تكتب في ملف ترحيل اسم مخطط غير `"public".`، واختبره على بيانات الإنتاج (قراءة فقط) قبل الدمج (انظر `docs/WORKFLOW.md`).
- اختبار `tests/tenant-isolation.test.ts` يمنع تسرب البيانات بين الشركات.

## 3. خريطة المجلدات

```
src/db/schema.ts            كل الجداول (Drizzle)
src/db/tenant.ts, index.ts  اتصال القاعدة وفصل الشركات
drizzle/                    الترحيلات 0001..0053 و meta/_journal.json
src/lib/                    منطق كل وحدة (خادم فقط)، ملف لكل وحدة تقريباً
src/app/(app)/<شاشة>/       شاشات المكتب: page.tsx (خادم) + actions.ts (إجراءات الخادم) + *-panel.tsx (نوافذ)
src/app/driver/             تطبيق السائق (جلسة منفصلة، 4 لغات، يعمل دون إنترنت)
src/app/share/, files/      روابط المشاركة العامة والملفات
src/lib/ai/, src/app/mcp/, src/app/oauth/   ربط كلود وChatGPT: موصل MCP (أدوات تستدعي دوال الشاشات نفسها داخل runInTenant وrunAsUser) ودخول OAuth بـ PKCE؛ أي أداة جديدة تُضاف لـ tools-read أو tools-write أو tools-approve بصلاحيتها
src/components/             المكونات المشتركة (انظر القسم 5)
src/data/                   بيانات ثابتة: nav.ts (القائمة والبحث)، reports.ts (مركز التقارير)، tours.ts (جولات الدليل)، journal.ts (مصادر القيود)، tax-codes.ts
tests/                      Vitest على قاعدة حقيقية
e2e/                        Playwright (seed.ts يزرع البيانات)
scripts/                    البناء، الترحيل، الزرع، check-deps.mjs، map-screens.ts
.semgrep/alkamal.yml        قواعد الفحص الأمني الخاصة بالبرنامج
.github/workflows/          ci.yml (فحصا check و security)، backup.yml (نسخة ليلية)
docs/                       هذه الوثائق وقواعد الدورات والحالات
```

## 4. القلب المحاسبي

- **كل رقم مالي من سطور القيود المرحّلة فقط.** القيد يُنشأ بـ `createJournalEntryTx(tx, …)` في `src/lib/ledger.ts` داخل معاملة المستند نفسه (المستند وقيده معاً أو لا شيء). الترقيم `nextDocumentNumber` (البادئة لنوع واحد فقط، اختبار `tests/doc-prefixes.test.ts`).
- **ضوابط داخل القاعدة نفسها** (`drizzle/0001_ledger_integrity.sql`): التوازن، لا ترحيل على حساب تجميعي أو موقوف، حسابات 5xxx تشترط مركز تكلفة المركبة، عملة السطر، والقيد المرحّل لا يُعدَّل والفترة المقفلة تمنع.
- منطق الترحيل لكل مستند: `waybill-posting.ts` (الشحنة)، `invoice-posting.ts` و`invoices.ts` (الفاتورة)، `purchases.ts` (فواتير الموردين والمصروفات وسندات الصرف)، `receipts.ts`، `payroll.ts`، `maintenance.ts`، `installments.ts`، `unpaid.ts`، `customer-charges.ts`، `accruals.ts`، `ecl.ts`، `inventory.ts`، `assets.ts`.
- التقارير `src/lib/reports.ts`، و«مصدر الرقم» `src/lib/source-lines.ts` و`drill-formulas.ts`.
- **تحذير الرصيد السالب** `src/lib/neg-confirm.ts` و`guardNegativeCash`/`negMode` في `ledger.ts`.
- **الحالات والانتقالات** لكل مستند في `docs/قواعد-الدورات-والحالات.md`.

## 5. المكونات المشتركة (استخدمها، لا تكرر)

| الحاجة | المكوّن |
|---|---|
| نافذة إضافة/تعديل | `RecordPanel` + `PanelSection` + `PanelField` (`record-panel.tsx`, `panel-ui.tsx`) |
| خانة حساب | `AccountField` + `toAccountOptions`؛ خانات «يُصرف من» تأخذ `moreOptions={await payFromTree()}` |
| قائمة منسدلة | `ComboBox` / `FormCombo` (مع `autoVehicle`/`autoDriver`) |
| تاريخ | `DateInput` (وفي الشيت `DatePickButton`) |
| شيت إدخال واستيراد | `SheetEditor`، `DataGrid`، `DocSheet` (مع `addRows`) |
| قائمة مستندات (كمبيوتر) | `desk-list.tsx` (`StatusTabs`, `NumDateCell`, `StatusCell`, `NextStepCell`, `BulkBar`…) + `DeskDrawer` |
| قائمة مستندات (جوال) | `DocCard`, `TapCard`, `MobileSheet` |
| صفحات | `PAGE_SIZE`, `pageOf` في `src/lib/paging.ts` + `Pager` |
| تأكيد | `askConfirm` (`unsaved-guard.ts`)، و`confirm` في `ActionForm` — لا `window.confirm` |
| رسالة فيها رابط | `MsgText` و`fillMsg` (`msg-links.ts`) |
| رقم يفتح مصدره | `Drill` و`FormulaDrill` (`drill.tsx`) |
| شارة الحالة | `Badge` في `ui.tsx` (ألوان ثابتة المعنى) |

## 6. كيف تضيف…

- **شاشة جديدة**: مجلد في `src/app/(app)/`، ثم بندها في `src/data/nav.ts` (أو `EXTRA_PAGES`) فيظهر مسارها وبحثها، وصلاحيتها في `src/lib/permissions.ts`، وجولتها في `src/data/tours.ts`، وطباعتها (اختبار `e2e/print-layout.spec.ts`).
- **إجراء خادم**: في `actions.ts` يبدأ بـ `requirePermission(entity, action)` أو `requireUser()`، محمي من التكرار بـ `once()`/`_op`. اختبار `tests/server-actions-guard.test.ts` يفشل بدونه.
- **جدول أو عمود**: `schema.ts` + ترحيل جديد (التالي 0053) + فهرس لكل عمود يُبحث أو يُصفّى به (قواعد السرعة في PROJECT.md).
- **مصدر قيد جديد**: اسمه العربي في `ENTRY_SOURCES` وتبويبه في `ENTRY_SOURCE_GROUPS` (`src/data/journal.ts`)، والاختبار يمنع غير ذلك.
- **تقرير**: في `src/data/reports.ts`، ومنطقه في `reports.ts`، وكل رقم بـ `Drill`.
- **بحث في قائمة**: `ilike` على الأعمدة النصية فقط، والرقمية بـ ``sql`${col}::text` ``.
- **ثابت مشترك**: لا يُصدَّر من ملف `"use client"` إلى صفحة خادم (ضعه في ملف عادي مثل `card-styles.ts`).

## 7. التشغيل والمراقبة

- **البيئة** (أسماء فقط): `DATABASE_URL`، `ADMIN_LOGIN`، `ADMIN_PASSWORD`، `SMTP_USER`، `SMTP_PASS`، `ERROR_ALERT_EMAIL`، `PLATFORM_OWNER_LOGIN`، `BREAKDOWN_APPROVAL_LIMIT` في Vercel؛ `BACKUP_DATABASE_URL` في أسرار GitHub. مثال محلي في `.env.example`.
- **سجل الأخطاء**: `platform.error_log`، يظهر في https://alkamal-erp.vercel.app/owner#errors ويُرسل بريداً (`src/lib/error-log.ts`).
- **النسخ الاحتياطي**: كل ليلة 2 فجراً بتوقيت الرياض (`backup.yml`)، 30 يوماً، مشفّرة بـ gpg (سر `BACKUP_ENCRYPTION_KEY`).
- **لوحة المالك**: `/owner` لإدارة الشركات المشتركة.
