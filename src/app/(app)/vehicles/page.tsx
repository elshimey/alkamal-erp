import Link from "next/link";
import { redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { customLabels } from "@/lib/custom-lists";
import { EmptyRow, PageHeader, Table, Td } from "@/components/ui";
import { ClickRow } from "@/components/click-row";
import { EdgeCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { ListActions } from "@/components/list-actions";
import { DocCards, Plate, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { Facts, RecordCardFace, TapCard } from "@/components/list-card";
import { entityPhotos, vehicleCategoryPhoto } from "@/lib/photos";
import { VehiclePhoto } from "@/components/vehicle-photo";
import { VehiclePanel } from "./vehicle-panel";

const STATUS = {
  active: { label: "تعمل", tone: "green" },
  maintenance: { label: "في الصيانة", tone: "amber" },
  stopped: { label: "متوقفة", tone: "gray" },
  sold: { label: "مباعة", tone: "gray" },
} as const;

export default async function VehiclesPage({ searchParams }: { searchParams: Promise<{ add?: string; new?: string; edit?: string; embed?: string; q?: string; status?: string; kind?: string }> }) {
  const user = await requirePermission("vehicles", "view");
  const sp = await searchParams;
  const canCreate = can(user.perms, "vehicles", "create");
  const canEdit = can(user.perms, "vehicles", "update");
  // الإضافة الجماعية في شيت واحد مع المركبات المسجلة (للاطلاع والتعديل ومنع التكرار)
  if (sp.add === "1" && canCreate) redirect("/records/vehicles/bulk?add=1");
  const editId = Number(sp.edit) || null;
  const panel = (sp.new === "1" && canCreate) || (editId && canEdit) ? <VehiclePanel id={editId} embed={sp.embed === "1"} initial={sp.q} /> : null;
  // من داخل مستند: النافذة وحدها دون الجدول
  if (panel && sp.embed === "1") return panel;
  const asset = alias(s.accounts, "asset");
  const [allRows, labels] = await Promise.all([
    db
      .select({ v: s.vehicles, typeName: s.vehicleTypes.nameAr, ccCode: s.costCenters.code, accCode: asset.code, accName: asset.nameAr })
      .from(s.vehicles)
      .leftJoin(s.vehicleTypes, eq(s.vehicleTypes.id, s.vehicles.vehicleTypeId))
      .innerJoin(s.costCenters, eq(s.costCenters.id, s.vehicles.costCenterId))
      .leftJoin(asset, eq(asset.id, s.vehicles.assetAccountId))
      .orderBy(asc(s.vehicles.plate)),
    customLabels(db),
  ]);
  const custom = (id: number | null) => (id ? labels.get(id) : undefined);
  const photos = await entityPhotos(db, "vehicles", allRows.map(({ v }) => v.id));
  const photoOf = (v: (typeof allRows)[number]["v"], typeName: string | null) => photos.get(v.id) ?? vehicleCategoryPhoto(typeName, v.assetKind === "trailer" || !!v.assetClassId);
  const isTrailer = (v: (typeof allRows)[number]["v"]) => v.assetKind === "trailer" || !!v.assetClassId;
  const byKind = allRows.filter(({ v }) => !sp.kind || (sp.kind === "trailer") === isTrailer(v));
  const rows = byKind.filter(({ v }) => !sp.status || v.status === sp.status);
  const tabHref = (p: { status?: string; kind?: string }) => {
    const q = new URLSearchParams();
    const st = "status" in p ? p.status : sp.status;
    const kd = "kind" in p ? p.kind : sp.kind;
    if (st) q.set("status", st);
    if (kd) q.set("kind", kd);
    return `/vehicles${q.size ? `?${q}` : ""}`;
  };

  return (
    <>
      <PageHeader title="المركبات" description="الرؤوس والمقطورات (السطحات). كل مركبة تنشئ مركز تكلفتها تلقائياً، وتُربط بحساب أصلها في شجرة الحسابات.">
        {(
          <ListActions
            bulkHref={canEdit && "/records/vehicles/bulk"}
            newHref={canCreate && "/vehicles?new=1"}
            newLabel="إضافة مركبة"
            addHref={canCreate && "/records/vehicles/bulk?add=1"}
            importHref={canCreate && "/import/vehicles"}
          />
        )}
      </PageHeader>
      <StatusTabs
        label="حالة المركبات"
        tabs={[
          { key: "", label: "الكل", count: byKind.length },
          ...(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((k) => ({ key: k, label: STATUS[k].label, count: byKind.filter(({ v }) => v.status === k).length, attn: k === "maintenance" })),
        ].map((x) => ({ ...x, href: tabHref({ status: x.key || undefined }), active: (sp.status ?? "") === x.key }))}
        summary={
          <span className="flex gap-1">
            {[
              ["", "الكل"],
              ["head", "الرؤوس"],
              ["trailer", "المقطورات"],
            ].map(([k, l]) => (
              <Link key={k} href={tabHref({ kind: k || undefined })} scroll={false} className={`rounded-full px-2.5 py-1 ${(sp.kind ?? "") === k ? "bg-asphalt-900 text-white" : "text-gray-600 hover:bg-gray-100"}`}>
                {l}
              </Link>
            ))}
          </span>
        }
      />
      <DocCards empty={allRows.length ? "لا توجد مركبات بهذه الشروط" : "لا توجد مركبات بعد"}>
        {rows.map(({ v, typeName, ccCode, accCode, accName }) => {
          const trailer = v.assetKind === "trailer" || !!v.assetClassId;
          const status = { label: custom(v.statusClassId) ?? STATUS[v.status].label, tone: STATUS[v.status].tone };
          const sub = [trailer ? (custom(v.assetClassId) ?? "مقطورة") : typeName, [v.make, v.model, v.year].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
          const facts: [string, React.ReactNode][] = [
            ["العداد", <span key="o" className="ltr-nums">{v.odometer.toLocaleString("en")} كم</span>],
            ["الملكية", custom(v.ownershipClassId) ?? (v.ownership === "owned" ? "مملوكة" : "مستأجرة")],
          ];
          const docs = `/fleet-documents/owner/${v.assetKind === "trailer" ? "trailer" : "vehicle"}-${v.id}`;
          return (
            <TapCard
              key={v.id}
              tone={status.tone}
              label={`المركبة ${v.plate}`}
              face={<RecordCardFace avatar={<VehiclePhoto src={photoOf(v, typeName)} />} name={v.plate} sub={sub} status={status} facts={facts} />}
              header={<RecordCardFace avatar={<VehiclePhoto src={photoOf(v, typeName)} />} name={v.plate} sub={sub} status={status} />}
              details={<Facts items={[...facts, ["حساب الأصل", accCode ? `${accCode} ${accName}` : "غير مربوطة"], ["مركز التكلفة", ccCode]]} />}
              footer={
                <>
                  {canEdit && (
                    <Link href={`/vehicles?edit=${v.id}`} scroll={false} className={sheetPrimary}>
                      تعديل البيانات
                    </Link>
                  )}
                  <Link href={docs} className={`${sheetBtn} col-span-2`}>
                    الوثائق
                  </Link>
                </>
              }
            />
          );
        })}
      </DocCards>
      {(
      <div className="max-md:hidden">
      <Table head={["", "اللوحة", "الفئة والطراز", "العداد", "الملكية", "الحالة", "حساب الأصل", "", ""]}>
        {rows.length === 0 && <EmptyRow cols={9}>{allRows.length ? "لا توجد مركبات بهذه الشروط" : "لا توجد مركبات بعد"}</EmptyRow>}
        {rows.map(({ v, typeName, ccCode, accCode, accName }) => {
          const trailer = isTrailer(v);
          const edit = `/vehicles?edit=${v.id}`;
          const row = (
            <>
              <Td className="w-20 py-2 pe-0">
                <VehiclePhoto src={photoOf(v, typeName)} size="row" />
              </Td>
              <Td className="whitespace-nowrap">
                {canEdit ? (
                  <Link href={edit} scroll={false} prefetch={false} className="hover:opacity-80">
                    <Plate>{v.plate}</Plate>
                  </Link>
                ) : (
                  <Plate>{v.plate}</Plate>
                )}
                <Sub>{trailer ? "مقطورة" : "رأس"}</Sub>
              </Td>
              <Td>
                {trailer ? (custom(v.assetClassId) ?? "مقطورة") : (typeName ?? "—")}
                <Sub>{[v.make, v.model, v.year].filter(Boolean).join(" ") || "—"}</Sub>
              </Td>
              <Td className="ltr-nums whitespace-nowrap">{v.odometer.toLocaleString("en")} كم</Td>
              <Td>{custom(v.ownershipClassId) ?? (v.ownership === "owned" ? "مملوكة" : "مستأجرة")}</Td>
              <StatusCell status={{ label: custom(v.statusClassId) ?? STATUS[v.status].label, tone: STATUS[v.status].tone }} />
              <Td className="text-xs">
                {accCode ? `${accCode} ${accName}` : <span className="text-amber-700">غير مربوطة</span>}
                <Sub>مركز {ccCode}</Sub>
              </Td>
              <Td>
                <Link href={`/fleet-documents/owner/${trailer ? "trailer" : "vehicle"}-${v.id}`} className="text-xs font-medium text-brand-700 hover:underline">
                  الوثائق
                </Link>
              </Td>
              <EdgeCell tone={STATUS[v.status].tone} />
            </>
          );
          return canEdit ? (
            <ClickRow key={v.id} href={edit} className="transition hover:bg-brand-50/40">
              {row}
            </ClickRow>
          ) : (
            <tr key={v.id}>{row}</tr>
          );
        })}
      </Table>
      </div>
      )}
      {panel}
    </>
  );
}
