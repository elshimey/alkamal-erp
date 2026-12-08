// فحص التداخل على الجوال (طلب أحمد 2026-12-08): يُستخدم من اختبار e2e/mobile-overlap.spec.ts.
// يبحث في الصفحة المفتوحة عن: 1) عنصر يخرج عن عرض الشاشة وليس داخل شريط يُسحب، 2) زر أو رابط أو خانة يغطيها عنصر آخر.
import type { Page } from "@playwright/test";

export async function overlapProblems(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    // نافذة إضافة مفتوحة (?new=1) تُفحص هي، وإلا محتوى الصفحة
    const root = document.querySelector("[role=dialog][aria-modal=true], dialog[open]") ?? document.querySelector("main") ?? document.body;
    const name = (el: Element) => {
      const t = (el.getAttribute("aria-label") || (el as HTMLElement).innerText || el.getAttribute("title") || el.getAttribute("name") || el.tagName).replace(/\s+/g, " ").trim();
      return t.slice(0, 40) || el.tagName.toLowerCase();
    };
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      if (el.closest("details:not([open]) > :not(summary), [aria-hidden=true], [hidden], dialog:not([open]), [data-formula-drill]")) return false;
      for (let a: Element | null = el; a; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
      }
      return true;
    };
    // ما بداخل شريط يُسحب أفقياً مسموح أن يتجاوز، بشرط أن يكون الشريط نفسه داخل الشاشة
    const scrolledOrClipped = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const ox = getComputedStyle(a).overflowX;
        if (ox === "auto" || ox === "scroll") {
          const ar = a.getBoundingClientRect();
          // الشريط الذي يُسحب يجب أن يكون هو نفسه داخل الشاشة؛ وإلا فهو الخلل (شريط الفترات كان يبدأ خارج الحافة)
          return ar.left >= -1 && ar.right <= vw + 1;
        }
      }
      return false;
    };
    // أقرب صندوق ظاهر (بطاقة أو شريط له خلفية أو إطار) يحوي العنصر: ما يتجاوز حافته يبدو متداخلاً ولو بقي داخل الشاشة
    const boxOf = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a);
        const bg = cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent";
        if (bg || cs.backgroundImage !== "none" || parseFloat(cs.borderLeftWidth) > 0) return a;
      }
      return null;
    };
    const outsideBox = (el: Element) => {
      const box = boxOf(el);
      if (!box) return false;
      const r = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      return r.left < b.left - 1 || r.right > b.right + 1;
    };
    const scrollers = Array.from(root.querySelectorAll("*")).filter((el) => ["auto", "scroll"].includes(getComputedStyle(el).overflowX) && visible(el));
    for (const el of scrollers) {
      if (outsideBox(el)) out.push(`شريط يُسحب يتجاوز حافة بطاقته: ${name(el)}`);
    }
    const targets = Array.from(root.querySelectorAll("a, button, input:not([type=hidden]), select, textarea, summary, h1, h2, h3")).filter(visible);
    const seen = new Set<string>();
    for (const el of targets) {
      const r = el.getBoundingClientRect();
      if ((r.left < -2 || r.right > vw + 2 || outsideBox(el)) && !scrolledOrClipped(el)) {
        const k = `خارج الشاشة أو بطاقته: ${name(el)}`;
        if (!seen.has(k)) {
          out.push(k);
          seen.add(k);
        }
      }
    }
    // التغطية: ننزل لكل عنصر ونسأل المتصفح أي عنصر في أعلاه عند وسطه وأطرافه
    const clickable = targets.filter((el) => !/^H\d$/.test(el.tagName)).slice(0, 250);
    for (const el of clickable) {
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior });
      const r = el.getBoundingClientRect();
      if (r.left < 0 || r.right > vw) continue;
      const pts: [number, number][] = [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + 4, r.top + 4],
        [r.right - 4, r.top + 4],
        [r.left + 4, r.bottom - 4],
        [r.right - 4, r.bottom - 4],
      ];
      let covered = 0;
      let by = "";
      for (const [x, y] of pts) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || el.contains(hit) || hit.contains(el)) continue;
        // الشريط العلوي والسفلي الثابتان ليسا تداخلاً (العنصر في الوسط بعد النزول إليه)
        // (أما داخل نافذة ثابتة فالتداخل بين خاناتها يُعد)
        let fixed = false;
        for (let a: Element | null = hit; a; a = a.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(a).position) && !a.contains(el)) fixed = true;
        if (fixed) continue;
        // عنصر داخل نفس الزر أو التسمية
        if (hit.closest("label") && hit.closest("label")?.contains(el)) continue;
        covered++;
        by = name(hit.closest("a,button,section,div") ?? hit);
      }
      if (covered >= 2) {
        const k = `مغطى: ${name(el)} ← تحت «${by}»`;
        if (!seen.has(k)) {
          out.push(k);
          seen.add(k);
        }
      }
    }
    window.scrollTo(0, 0);
    return out;
  });
}
