"use client";

// قائمة اختيار بالبحث: النتائج تضيق مع كل حرف، وآخر خيار «+ إضافة» يفتح نافذة الإضافة السريعة.
// تُستخدم في خلايا الشيت وسطور المستندات وحقول النماذج.

import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { QuickKind, QuickOption } from "@/lib/quick-add-types";
import { QuickAddDialog } from "./quick-add-dialog";
import { AccountAddDialog } from "./account-add-dialog";
import { filterOptions, norm } from "@/lib/filter-options";
import { vehicleOnDate } from "@/lib/driver-vehicle";

// ما يُضاف في هذه الصفحة يظهر فوراً في كل القوائم من النوع نفسه (كل صفوف الشيت)
const created = new Map<QuickKind, QuickOption[]>();
const listeners = new Set<() => void>();
let version = 0;
export function addCreatedOption(kind: QuickKind, option: QuickOption) {
  const list = created.get(kind) ?? [];
  if (!list.some((o) => o.value === option.value))
    created.set(kind, [...list, option]);
  version++;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
/** يعيد دالة تضيف للخيارات ما أُنشئ من نوعها في هذه الصفحة. */
export function useCreatedOptions() {
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  return <T extends QuickOption>(
    kind: QuickKind | undefined,
    options: T[] | undefined,
  ): T[] => {
    const base = options ?? [];
    // الحساب الجديد يظهر فقط في الخانات التي تعرض حسابات من مجموعته
    const extra = (kind ? (created.get(kind) ?? []) : []).filter((e) => !e.groupCode || base.some((b) => b.groupCode === e.groupCode));
    return extra.length
      ? [
          ...base,
          ...(extra.filter(
            (e) => !base.some((b) => b.value === e.value),
          ) as T[]),
        ]
      : base;
  };
}

type InputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "onKeyDown" | "defaultValue"
>;

export function ComboBox({
  value,
  options,
  onChange,
  create,
  free,
  placeholder,
  className,
  inputProps,
  onKeyDownClosed,
  onCreated,
  disabled,
  allowEmpty = true,
  autoOpen = false,
  scope,
  createPrefix = "",
  moreOptions,
}: {
  value: string;
  options: QuickOption[];
  onChange: (value: string, option?: QuickOption) => void;
  /** زر الإضافة السريعة لهذا النوع */
  create?: QuickKind;
  /** نص حر مع اقتراحات (المرسل والمستلم): القيمة هي النص نفسه */
  free?: boolean;
  placeholder?: string;
  className?: string;
  inputProps?: InputProps & Record<`data-${string}`, string>;
  /** مفاتيح الأسهم وEnter حين تكون القائمة مغلقة (للتنقل بين صفوف الشيت) */
  onKeyDownClosed?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onCreated?: (option: QuickOption) => void;
  disabled?: boolean;
  allowEmpty?: boolean;
  /** تفتح القائمة فور ظهور الخانة (خلية شيت نُقر عليها) */
  autoOpen?: boolean;
  /** نطاق الإضافة السريعة (رمز الحساب الأب لحساب جديد مثلاً) */
  scope?: string;
  /** بادئة تُضاف لقيمة ما أُنشئ («vehicle:» في صاحب الوثيقة) */
  createPrefix?: string;
  /** باقي الشجرة: بند «عرض كل الشجرة» داخل القائمة نفسها يضيفها بعد المقترحة، والبحث يشملها دائماً (خانات الدفع) */
  moreOptions?: QuickOption[];
}) {
  const withCreated = useCreatedOptions();
  const extra = useMemo(() => moreOptions?.filter((o) => !options.some((x) => x.value === o.value)) ?? [], [moreOptions, options]);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(autoOpen);
  // الشجرة كاملة: بالزر، أو عند البحث، أو حين تكون القيمة المختارة من خارج المقترحة
  const full = extra.length > 0 && (expanded || !!query?.trim() || extra.some((o) => o.value === value));
  const base = useMemo(() => (full ? [...options, ...extra] : options), [full, options, extra]);
  // ما أُضيف من هذه الخانة نفسها يبقى فيها ولو كان من مجموعة أخرى
  const [mine, setMine] = useState<QuickOption[]>([]);
  const shared = withCreated(create, base);
  const all = useMemo(() => (mine.length ? [...shared, ...mine.filter((m) => !shared.some((o) => o.value === m.value))] : shared), [shared, mine]);
  const wide = options.some((o) => o.code);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // قائمة واحدة مفتوحة في كل مرة (قاعدة الواجهة): فتح هذه يغلق أي قائمة أخرى مفتوحة (بعد Ctrl+D مثلاً)
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    closeOpenCombo?.();
    closeOpenCombo = close;
    return () => {
      if (closeOpenCombo === close) closeOpenCombo = null;
    };
  }, [open]);
  // فُتحت القائمة بنقرة الماوس التي أنشأت الحقل؛ تلك النقرة نفسها لا تغلقها
  const skipClick = useRef(autoOpen);
  useEffect(() => {
    if (!skipClick.current) return;
    const t = setTimeout(() => (skipClick.current = false), 400);
    return () => clearTimeout(t);
  }, []);
  const [active, setActive] = useState(0);
  // في الخانة الحرة لا يُختار اقتراح بـ Enter إلا إذا تنقّل المستخدم إليه بالأسهم
  const [moved, setMoved] = useState(false);
  const [dialog, setDialog] = useState<string | null>(null);
  // نص كُتب ولا يطابق أي خيار: تنبيه «غير موجود» مع زر الإضافة
  const [missing, setMissing] = useState<string | null>(null);
  useEffect(() => {
    if (missing == null) return;
    const t = setTimeout(() => setMissing(null), 8000);
    return () => clearTimeout(t);
  }, [missing]);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    width: number;
    up: boolean;
    host: HTMLElement;
  } | null>(null);

  const selected = free ? undefined : all.find((o) => o.value === value);
  // الحساب يظهر باسمه ورقمه بجانبه
  const text = query ?? (free ? value : selected ? (selected.code ? `${selected.label} · ${selected.code}` : selected.label) : value);
  const shown = useMemo(() => filterOptions(all, query ?? ""), [all, query]);
  const q = (query ?? "").trim();
  const exact = q ? all.find((o) => norm(o.label) === norm(q)) : undefined;
  // رقم وحده ليس اسم حساب جديد: البحث برقم حساب غير موجود لا يقترح «+ إضافة «5108»» (ملاحظة العميل التجريبي 31)
  const createItem = create && !exact && !(create === "account" && /^\s*\d+\s*$/.test(q)) ? 1 : 0;
  const total = shown.length + createItem;

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = inputRef.current?.getBoundingClientRect();
      if (!r) return;
      const host = (inputRef.current?.closest("dialog[open]") as HTMLElement | null) ?? document.body;
      const up = r.bottom + 280 > window.innerHeight && r.top > 300;
      const width = Math.max(r.width, wide ? 300 : 240);
      setPos({
        top: up ? r.top : r.bottom,
        left: Math.max(4, r.left - Math.max(0, width - r.width)),
        width,
        up,
        host,
      });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, wide]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-i="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (o: QuickOption) => {
    setMissing(null);
    onChange(o.value, o);
    setQuery(null);
    setOpen(false);
  };
  const startCreate = (text = q) => {
    setOpen(false);
    setMissing(null);
    setDialog(text);
  };

  /** عند مغادرة الخانة: النص المكتوب يُطابق خياراً أو يُلغى */
  const commit = () => {
    // فتح نافذة الإضافة ينقل التركيز منها، فلا يُعد النص «غير موجود»
    if (query == null || dialog != null) return;
    if (free) onChange(query.trim());
    else if (!q) {
      if (allowEmpty) onChange("");
    } else {
      const hit = exact ?? (shown.length === 1 ? shown[0] : undefined);
      if (hit) onChange(hit.value, hit);
      else setMissing(q);
    }
    setQuery(null);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (open && total > 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setMoved(true);
        setActive(
          (a) => (a + (e.key === "ArrowDown" ? 1 : -1) + total) % total,
        );
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (free && !moved) commit();
        else if (active < shown.length) pick(shown[active]);
        else startCreate();
        return;
      }
    }
    if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
      if (free) commit();
      else setQuery(null);
      return;
    }
    if (e.altKey && e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive(0);
      return;
    }
    if (e.key === "Tab") commit();
    onKeyDownClosed?.(e);
  };

  // داخل نافذة مفتوحة تظهر القائمة تحت الخانة ضمن النافذة (ما خارج النافذة لا يستجيب للنقر)، وتُمرَّر النافذة لتظهر كاملة
  const inDialog = !!pos && pos.host !== document.body;
  useEffect(() => {
    if (open && inDialog) listRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, inDialog]);
  const place = (list: ReactNode) => (inDialog ? list : createPortal(list, document.body));
  // سهم يوضح أن الخانة قائمة اختيار (عدا الخانة الحرة)
  const arrow = !free;
  return (
    <span className="relative block">
      <input
        {...inputProps}
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        disabled={disabled}
        value={text}
        placeholder={placeholder}
        className={className}
        style={arrow ? { paddingInlineEnd: "1.6rem" } : undefined}
        onChange={(e) => {
          setMissing(null);
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
          setMoved(false);
          // الخانة الحرة تحفظ ما يُكتب أولاً بأول (والمعاينة تتحدث معه)
          if (free) onChange(e.target.value);
        }}
        onClick={() => {
          if (skipClick.current) return void (skipClick.current = false);
          if (!disabled) setOpen((o) => !o);
        }}
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          inputProps?.onFocus?.(e);
          e.target.select();
        }}
        onBlur={(e) => {
          inputProps?.onBlur?.(e);
          commit();
          // الانتقال لخانة أخرى يغلق قائمة هذه الخانة دائماً، حتى لو لم يُكتب فيها شيء
          setOpen(false);
        }}
      />
      {arrow && (
        <span aria-hidden className={`pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[10px] transition ${open ? "rotate-180 text-brand-700" : "text-gray-400"}`}>
          ▼
        </span>
      )}
      {missing != null && !open && (
        <span role="alert" className="absolute start-0 top-full z-[60] mt-1 flex items-center gap-2 whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs text-amber-900 shadow-md">
          «{missing}» غير موجود في القائمة
          {create && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => startCreate(missing)} className="font-semibold text-brand-800 underline">
              + أضفه
            </button>
          )}
          <button type="button" aria-label="إغلاق" onClick={() => setMissing(null)} className="text-amber-700">
            ×
          </button>
        </span>
      )}
      {open &&
        pos &&
        total > 0 &&
        place(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            data-popover
            dir="rtl"
            onMouseDown={(e) => e.preventDefault()}
            // داخل <label> النقر على خيار لا يعيد فتح القائمة عبر الخانة
            onClick={(e) => e.preventDefault()}
            style={
              inDialog
                ? { position: "absolute", top: "100%", insetInlineStart: 0, marginTop: 2, minWidth: "100%", width: pos.width }
                : {
                    position: "fixed",
                    left: pos.left,
                    width: pos.width,
                    ...(pos.up ? { bottom: window.innerHeight - pos.top + 2 } : { top: pos.top + 2 }),
                  }
            }
            className="z-[90] max-h-64 overflow-y-auto rounded-xl border border-gray-200 bg-white py-1 text-sm shadow-xl"
          >
            {shown.map((o, i) => (
              <Fragment key={o.value}>
                {!q && o.group && o.group !== shown[i - 1]?.group && (
                  <li role="presentation" className="sticky top-0 z-[1] flex items-center justify-between gap-3 border-y border-gray-100 bg-gray-50 px-3 py-1.5 text-xs font-bold text-gray-800 first:border-t-0">
                    <span>{o.group}</span>
                    {o.groupCode && (
                      <span dir="ltr" className="ltr-nums font-normal text-gray-400">
                        {o.groupCode}
                      </span>
                    )}
                  </li>
                )}
                <li
                  data-i={i}
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(o)}
                  className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 ${i === active ? "bg-brand-50 text-brand-900" : ""} ${o.value === value ? "font-semibold" : ""} ${!q && o.group ? "ps-5" : ""}`}
                >
                  <span className={!q && o.group && o.code ? "border-s-2 border-gray-200 ps-2.5" : ""}>
                    {o.label}
                    {/* «الاسم · الرصيد 6,000.00» بفاصل ظاهر لا يلتصق بالاسم عند النسخ أو القراءة (ملاحظة العميل التجريبي 30) */}
                    {o.balance != null && (
                      <span className="ms-2 inline-block text-[11px] font-normal text-gray-400" title="الرصيد الآن">
                        {" · الرصيد "}
                        <span dir="ltr" className={`ltr-nums ${o.balance < 0 ? "text-red-600" : "text-emerald-700"}`}>
                          {o.balance.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </span>
                    )}
                    {q && o.code && o.group && <span className="ms-2 text-[11px] font-normal text-gray-400">· {o.group}</span>}
                  </span>
                  {o.code ? (
                    <span dir="ltr" className="ltr-nums shrink-0 text-[11px] font-normal text-gray-400">
                      <span className="sr-only"> </span>
                      {o.code}
                    </span>
                  ) : (
                    (q ? o.group : o.hint) && <span className="shrink-0 text-[11px] font-normal text-gray-400">{q ? o.group : o.hint}</span>
                  )}
                </li>
              </Fragment>
            ))}
            {createItem > 0 && (
              <li
                data-i={shown.length}
                role="option"
                aria-selected={active === shown.length}
                onMouseEnter={() => setActive(shown.length)}
                onClick={() => startCreate()}
                className={`cursor-pointer border-t border-gray-100 px-3 py-2 font-semibold text-brand-800 ${active === shown.length ? "bg-brand-50" : ""}`}
              >
                + إضافة {q ? `«${q}»` : "جديد"}
              </li>
            )}
            {extra.length > 0 && !q && (
              <li role="presentation" className="sticky bottom-0 border-t border-gray-100 bg-white">
                <button
                  type="button"
                  data-tree-toggle
                  onClick={() => {
                    setExpanded((v) => !v);
                    setActive(0);
                  }}
                  className="w-full px-3 py-2 text-start text-sm font-semibold text-brand-700 hover:bg-brand-50"
                >
                  {expanded ? "↑ المقترحة فقط" : "↓ عرض كل الشجرة (كل حسابات الأصول والالتزامات)"}
                </button>
              </li>
            )}
          </ul>,
        )}
      {dialog != null && create === "account" && (
        <AccountAddDialog
          scope={scope}
          options={all}
          initial={dialog}
          onClose={() => {
            setDialog(null);
            setQuery(null);
            setTimeout(() => inputRef.current?.focus());
          }}
          onDone={(o) => {
            setMine((m) => [...m, o]);
            addCreatedOption("account", o);
            setMissing(null);
            onCreated?.(o);
            onChange(o.value, o);
          }}
        />
      )}
      {dialog != null && create && create !== "account" && (
        <QuickAddDialog
          kind={create}
          scope={scope}
          initial={dialog}
          onClose={() => {
            setDialog(null);
            setQuery(null);
            setTimeout(() => inputRef.current?.focus());
          }}
          onDone={(created) => {
            const o = createPrefix ? { ...created, value: createPrefix + created.value } : created;
            addCreatedOption(create, o);
            setMissing(null);
            onCreated?.(o);
            onChange(o.value, o);
          }}
        />
      )}
    </span>
  );
}

let closeOpenCombo: (() => void) | null = null;

/** اسم خانة المركبة التي يملؤها اختيار السائق، واسم خانة تاريخ المستند في النموذج نفسه. */
export type AutoVehicle = { name: string; dateName?: string };

/**
 * يربط حقل القائمة المخفي بباقي النموذج: يستقبل قيمة من خانة أخرى (الحدث combo:set)،
 * ويملأ المركبة المسندة للسائق المختار في تاريخ المستند عبر الحدث نفسه.
 */
export function useComboLink(hidden: RefObject<HTMLInputElement | null>, apply: (v: string) => void) {
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });
  useEffect(() => {
    const el = hidden.current;
    if (!el) return;
    const on = (e: Event) => applyRef.current(String((e as CustomEvent).detail ?? ""));
    el.addEventListener("combo:set", on);
    return () => el.removeEventListener("combo:set", on);
  }, [hidden]);
  return (option: QuickOption | undefined, auto: AutoVehicle | undefined) => {
    const el = hidden.current;
    if (!auto || !el || !option?.periods) return;
    const scope: ParentNode = el.form ?? el.closest("[data-combo-scope]") ?? document;
    const date = auto.dateName ? scope.querySelector<HTMLInputElement>(`[name="${auto.dateName}"]`)?.value : null;
    const v = vehicleOnDate(option.periods, date);
    if (v) scope.querySelector(`input[type="hidden"][name="${auto.name}"]`)?.dispatchEvent(new CustomEvent("combo:set", { detail: v }));
  };
}

/** حقل نموذج بالبحث وزر الإضافة؛ القيمة تُرسل في حقل مخفي بالاسم المعطى. */
export function ComboField({
  name,
  options,
  defaultValue = "",
  create,
  required,
  placeholder,
  onChange,
  autoVehicle,
  autoDriver,
}: {
  name: string;
  options: QuickOption[];
  defaultValue?: string;
  create?: QuickKind;
  required?: boolean;
  placeholder?: string;
  onChange?: (value: string) => void;
  /** خانة السائق: اختياره يملأ خانة المركبة بالمسندة له في تاريخ المستند */
  autoVehicle?: AutoVehicle;
  /** خانة المركبة: اختيارها يملأ خانة السائق بالمسند لها في تاريخ المستند */
  autoDriver?: AutoVehicle;
}) {
  const [value, setValue] = useState(defaultValue);
  const hidden = useRef<HTMLInputElement>(null);
  const link = useComboLink(hidden, (v) => {
    setValue(v);
    onChange?.(v);
  });
  return (
    <div className="relative">
      <input ref={hidden} type="hidden" name={name} value={value} />
      <ComboBox
        value={value}
        options={options}
        create={create}
        placeholder={placeholder ?? "ابحث أو اختر…"}
        onChange={(v, o) => {
          setValue(v);
          onChange?.(v);
          link(o ?? options.find((x) => x.value === v), autoVehicle ?? autoDriver);
        }}
        inputProps={{ required: required && !value, "aria-required": required }}
        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
      />
    </div>
  );
}
