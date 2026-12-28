import type { ProjectData, RunProvenanceRecord, SimulationResult } from '../types/project';

/** Semantic application version stamped on every project export, PDF, CSV, and library archive. */
export const APP_VERSION = '2.1.0-consultancy';

/** Empirical validation status & independent engineering review disclosure (Step 10 declaration). */
export const VALIDATION_STATUS_EN: readonly string[] = [
  'Bottled water line (34,000 bottles/h): 29,656/h modelled against 29,502/h measured (+0.52%), availability 87.41% vs 86.81%, filler identified as bottleneck as published.',
  'Pharmaceutical packaging line: calibration only (48.5% modelled vs 53.2% measured availability, -4.7 pp), reached by sweeping unpublished buffer sizes — not a blind prediction.',
  'Automotive assembly line: agrees with a separate simulation model to -0.17%, not measured plant output.',
  'No whole-plant empirical validation dataset exists in this build. Every number produced is a statement about internal model consistency, not about agreement with a physical factory.',
  'No independent engineering review has signed off the routing, operator, or buffer models against a real plant. Until signed off, MK LineSim is a scenario-comparison instrument, not a consultancy sign-off tool.',
];

export const VALIDATION_STATUS_AR: readonly string[] = [
  'خط تعبئة مياه (34,000 زجاجة/ساعة): 29,656/ساعة بالمحاكاة مقابل 29,502/ساعة مقاسة (+0.52%)، التوافر 87.41% مقابل 86.81% مع تطابق نقطة الاختناق.',
  'خط تغليف دوائي: معايرة فقط (48.5% مقابل 53.2% توافر مقاس، فرق -4.7 نقطة مئوية) بعد تجريب سعات مخازن غير منشورة — وليست تنبؤاً أعمى.',
  'خط تجميع سيارات: تطابق مع نموذج محاكاة آخر بنسبة -0.17% وليس مع قياسات مصنع فعلي.',
  'لا توجد معايرة تجريبية لمصنع كامل في هذا الإصدار؛ كل رقم يُعبّر عن الاتساق الداخلي للنموذج وليس عن تطابقه مع مصنع حقيقي.',
  'لم تتم مراجعة هندسية مستقلة لنماذج التوجيه والعمالة والمخازن على خط حقيقي؛ الأداة مخصصة لمقارنة السيناريوهات وليست للاعتماد الاستشاري المنفرد.',
];

/** Structural modelling limits that must be disclosed in every client engineering artefact (Step 10). */
export const MODELLING_LIMITS_EN: readonly string[] = [
  'Reentrant flow: returning a unit to an earlier station by route (as opposed to the per-unit rework counter) is not supported.',
  'Buffer-driven speed control: lines that slow smoothly as downstream buffers fill (instead of stopping) are not modelled.',
  'Paced lines: lines whose takt is enforced by a moving conveyor or synchronous index table rather than machine cycle and buffer state are approximated as asynchronous buffered stages.',
  'Conveyor accumulation: modelled via discrete pitch, capacity, and entry delay rather than continuous belt accumulation density and back-pressure.',
  'Operator travel and contention: operators are modelled as shared resources with travel times, not decomposed task-element work content, so formal labour-content line balancing is outside scope.',
  'Multi-product changeover at scale (no campaign sequencing): sequencing supports per-unit product lists and mix rules, not batch campaigns (e.g. "run 500 units of A, change over, run B").',
];

export const MODELLING_LIMITS_AR: readonly string[] = [
  'التدفق المرتد (Reentrant flow): عودة المنتج لمحطة سابقة ضمن المسار (بخلاف عداد إعادة التشغيل) غير مدعومة.',
  'التحكم في السرعة حسب المخزون (Buffer-driven speed control): إبطاء الخط تدريجياً عند امتلاء المخزن اللاحق بدلاً من التوقف غير ممثَّل.',
  'الخطوط المتزامنة (Paced lines): الخطوط المحكومة بسرعة سير متحرك أو فهرسة متزامنة يتم تقريبها كمراحل غير متزامنة بمخازن بينية.',
  'تراكم السيور (Conveyor accumulation): ممثَّل عبر الخطوة الفيزيائية وزمن الدخول المتقطع وليس كتراكم مستمر وضغط خلفي كامل.',
  'حركة العمال ومنافسة الموارد: العامل ممثَّل كمورد بزمن انتقال وليس كمجموعة مهام تفصيلية لموازنة محتوى العمل البشري.',
  'تعدد المنتجات والتغيير على نطاق واسع (بدون جدولة حملات Campaign sequencing): التسلسل يدعم قوائم وحدات وقواعد خلط ولا يدعم تشغيل حملات كاملة (مثل 500 وحدة A ثم تغيير إلى B).',
];

// Compact FIPS 180-4 SHA-256 (synchronous, zero-dependency, works identically in Browser & Node)
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256HexSync(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export function buildRunProvenanceMetadata(
  project: ProjectData,
  result?: SimulationResult | null
): RunProvenanceRecord {
  const rep = result?.replicatedSummary;
  const meta = project.cadImportMeta;
  const projProv = project.provenanceRecord;
  return {
    appVersion: APP_VERSION,
    seed: project.simulationConfig.randomSeed,
    replications: rep?.replications ?? 1,
    sourceFileName: projProv?.sourceFileName || meta?.sourceFileName,
    sourceFileHash: projProv?.sourceFileHash || meta?.sourceFileHash,
    operatorName: project.operatorName?.trim() || 'Unspecified Operator',
    runHorizonSec: project.simulationConfig.durationSec,
    warmupSec: project.simulationConfig.warmupSec ?? 0,
    shiftCount: result?.kpis.simulatedShiftCount ?? Math.max(1, project.simulationConfig.shifts.length),
    acceptedDropCount: meta?.acceptedDropCount ?? projProv?.acceptedDropCount,
    droppedItemCount: meta?.droppedItemCount ?? projProv?.droppedItemCount,
    unscaledLayout: meta?.unscaledLayout,
    generatedAt: result?.completedAtWallTime || new Date().toISOString(),
  };
}
