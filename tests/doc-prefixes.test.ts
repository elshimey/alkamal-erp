import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOTE_KINDS } from "@/data/sales";

// بادئة الرقم لنوع مستند واحد فقط (ملاحظة العميل التجريبي 12، 2026-12-01): كانت BR للأعطال والتسويات معاً
// وPR للمسيرات وطلبات الشراء، فتكرر الرقم نفسه لمستندين ولم يعرف /go/ أيهما يفتح.
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith(".ts") ? [join(dir, f)] : []));

describe("بادئات أرقام المستندات", () => {
  it("كل بادئة لنوع مستند واحد", () => {
    const owners = new Map<string, Set<string>>();
    const add = (prefix: string, type: string) => owners.set(prefix, (owners.get(prefix) ?? new Set()).add(type));
    for (const f of files("src/lib")) {
      for (const m of readFileSync(f, "utf8").matchAll(/nextDocumentNumber\(\w+,\s*"([a-z_]+)",\s*"([A-Z]+)"/g)) add(m[2], m[1]);
    }
    for (const [kind, k] of Object.entries(NOTE_KINDS)) add(k.prefix, `note_${kind}`);
    for (const [kind, prefix] of Object.entries({ adjustment: "ADJ", transfer: "TRF", count: "CNT" })) add(prefix, `stock_${kind}`);
    const shared = [...owners].filter(([, t]) => t.size > 1).map(([p, t]) => `${p}: ${[...t].join("، ")}`);
    expect(shared).toEqual([]);
    expect(owners.get("REC")).toEqual(new Set(["bank_reconciliation"]));
    expect(owners.get("PRQ")).toEqual(new Set(["purchase_request"]));
  });
});
