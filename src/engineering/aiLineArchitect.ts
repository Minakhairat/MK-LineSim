import { ProjectData, SimulationResult } from '../types/project';
import {
  AiBlueprintStation,
  AiLineBlueprint,
  AiStationRole,
  compileBlueprintToProject,
} from './aiBlueprintCompiler';

export type AiEngineMode = 'offline_smart' | 'gemini_api';

export interface AiGenerationOutcome {
  blueprint: AiLineBlueprint;
  project: ProjectData;
  engineUsed: AiEngineMode;
  modelUsed?: string;
  parsedHighlightsEn: string[];
  parsedHighlightsAr: string[];
  warningNote?: string;
}

const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function normalizePromptText(raw: string): string {
  return raw
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS[ch] ?? ch)
    .replace(/[،]/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNumberBeforeOrAfter(text: string, patterns: RegExp[]): number | undefined {
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      for (let i = 1; i < m.length; i++) {
        if (m[i] !== undefined) {
          const val = Number(String(m[i]).replace(/,/g, ''));
          if (Number.isFinite(val) && val > 0) return val;
        }
      }
    }
  }
  return undefined;
}

function detectProductProfile(norm: string): {
  productName: string;
  productCode: string;
  industryType: string;
  dims: { length: number; width: number; height: number };
  weightKg: number;
} {
  const lower = norm.toLowerCase();

  // Check explicit L x W x H dimensions in mm or cm
  const dimMatch = norm.match(
    /(\d{2,4}(?:\.\d+)?)\s*[x×*]\s*(\d{2,4}(?:\.\d+)?)\s*[x×*]\s*(\d{2,4}(?:\.\d+)?)\s*(mm|cm|m|مم|سم|متر)?/i
  );
  let customDims: { length: number; width: number; height: number } | undefined;
  if (dimMatch) {
    const a = Number(dimMatch[1]);
    const b = Number(dimMatch[2]);
    const c = Number(dimMatch[3]);
    const unit = (dimMatch[4] || '').toLowerCase();
    const scale =
      unit === 'mm' || unit === 'مم' || a > 100
        ? 0.001
        : unit === 'cm' || unit === 'سم' || a > 10
        ? 0.01
        : 1;
    if (a > 0 && b > 0 && c > 0) {
      customDims = {
        length: Number((a * scale).toFixed(3)),
        width: Number((b * scale).toFixed(3)),
        height: Number((c * scale).toFixed(3)),
      };
    }
  }

  if (/ميكروويف|microwave/i.test(norm)) {
    const liters = extractNumberBeforeOrAfter(norm, [/(\d{2})\s*(?:لتر|l\b|liter)/i]);
    const is28 = !liters || (liters >= 25 && liters <= 32);
    return {
      productName: liters
        ? `Microwave Cabinet ${liters}L (كابينة ميكروويف ${liters} لتر)`
        : 'Microwave Cabinet 28L (كابينة ميكروويف 28 لتر)',
      productCode: liters ? `MWC-${liters}L` : 'MWC-28L',
      industryType: 'Home Appliances / Sheet Metal Welding',
      dims: customDims || (is28 ? { length: 0.513, width: 0.41, height: 0.307 } : { length: 0.48, width: 0.38, height: 0.29 }),
      weightKg: 4.8,
    };
  }
  if (/مبرد|air\s*cooler|تكييف|ac\b/i.test(lower)) {
    return {
      productName: /تكييف|ac\b/i.test(lower) ? 'AC Unit Chassis (وحدة تكييف)' : 'Desert Air Cooler (مبرد هواء)',
      productCode: /تكييف|ac\b/i.test(lower) ? 'AC-15HP' : 'DAC-60L',
      industryType: 'HVAC & Home Appliances',
      dims: customDims || { length: 0.72, width: 0.52, height: 1.05 },
      weightKg: 14.5,
    };
  }
  if (/غسال|washing/i.test(lower)) {
    return {
      productName: 'Washing Machine Cabinet (كابينة غسالة)',
      productCode: 'WM-8KG',
      industryType: 'Home Appliances Assembly',
      dims: customDims || { length: 0.6, width: 0.6, height: 0.85 },
      weightKg: 12.0,
    };
  }
  if (/ثلاج|fridge|refrigerator/i.test(lower)) {
    return {
      productName: 'Refrigerator Cabinet (كابينة ثلاجة)',
      productCode: 'REF-350L',
      industryType: 'Home Appliances Manufacturing',
      dims: customDims || { length: 0.7, width: 0.68, height: 1.65 },
      weightKg: 24.0,
    };
  }
  if (/تعبئ|تغليف|عصير|زجاج|كرتون|packaging|bottl|food/i.test(lower)) {
    return {
      productName: 'Packaged Carton Unit (كرتونة منتج)',
      productCode: 'PKG-01',
      industryType: 'FMCG & Packaging',
      dims: customDims || { length: 0.4, width: 0.3, height: 0.28 },
      weightKg: 3.5,
    };
  }
  return {
    productName: 'Manufactured Unit (منتج صناعي)',
    productCode: 'PRD-01',
    industryType: 'Discrete Manufacturing',
    dims: customDims || { length: 0.55, width: 0.42, height: 0.35 },
    weightKg: 6.0,
  };
}

/**
 * Parses natural-language Arabic (including Egyptian Arabic) or English production line descriptions
 * into a structured AiLineBlueprint with zero external API dependencies.
 */
export function parsePromptOfflineToBlueprint(prompt: string): AiLineBlueprint {
  const norm = normalizePromptText(prompt);
  const product = detectProductProfile(norm);

  // Strip only the local out-of-scope department clause (e.g. "لقسم الدهانات (القسم خارج الدراسة)" or "painting is outside scope")
  const scopedText = norm
    .replace(
      /(?:(?:و\s*بعد\s*كدا|ثم|إلى|لـ?|to)?\s*(?:بيروحوا\s*)?(?:قسم|مرحلة|department|dept)?\s*[^.,،\n()]{0,28})?\([^)]*(?:خارج الدراسة|خارج النطاق|outside(?:\s+the)?\s+scope)[^)]*\)/gi,
      ' '
    )
    .replace(
      /(?:قسم|مرحلة|department|dept)?\s*[^.,،\n]{0,24}(?:خارج الدراسة|خارج النطاق|outside(?:\s+the)?\s+scope)/gi,
      ' '
    )
    .replace(/\s+/g, ' ');

  // 1. Target daily output
  const targetDailyUnits =
    extractNumberBeforeOrAfter(scopedText, [
      /(?:قوة\s*إنتاج[هة]?|إنتاج[هة]?|هدف|المستهدف|target(?:ing)?|output|capacity|produce[sd]?)\s*(?:هو|حوالي|حوالى|:|=|of)?\s*(\d{2,6})/i,
      /(\d{2,6})\s*(?:كابين[ةه]|قطع[ةه]|وحد[ةه]|منتج|جهاز|كرتون[ةه]|cabinets?|units?|pcs|pieces?)\s*(?:في\s*اليوم|يومياً|يوميا|\/day|per\s*day|في\s*الوردي[ةه]|\/shift|per\s*shift)/i,
      /(\d{3,6})\s*(?:كابين[ةه]|وحد[ةه]|قطع[ةه]|cabinets?|units?)/i,
    ]) ?? 500;

  // 2. Shift hours (handle "الاساسي 8 ساعات بس بنشغل 12 بالاضافي" -> pick the higher active 12h!)
  const hourMatches = [...scopedText.matchAll(/(\d{1,2}(?:\.\d+)?)\s*(?:ساعات|ساع[ةه]|hours?|hrs?|h\b)/gi)]
    .map((m) => Number(m[1]))
    .filter((h) => h >= 4 && h <= 24);
  const shiftDurationHours = hourMatches.length > 0 ? Math.max(...hourMatches) : 8;

  const breakDurationMin =
    extractNumberBeforeOrAfter(scopedText, [
      /(?:بريك|راح[ةه]|break)\D{0,12}(\d{1,3})\s*(?:دقيق[ةه]|دقائق|min|m\b)/i,
      /(\d{1,3})\s*(?:دقيق[ةه]|دقائق|min)\s*(?:بريك|راح[ةه]|break)/i,
    ]) ?? (shiftDurationHours >= 10 ? 45 : 30);

  const netShiftSec = Math.max(3600, shiftDurationHours * 3600 - breakDurationMin * 60);

  // 3. Cycle time (seconds) — match explicit number+sec or cycle time = number without crossing commas/periods
  const explicitCycleSec = extractNumberBeforeOrAfter(scopedText, [
    /(\d{1,4}(?:\.\d+)?)\s*(?:ثاني[ةه]|ثوان|seconds?|sec\b|s\b)\s*(?:cycle(?:\s*time)?)?/i,
    /(?:زمن\s*(?:دور[ةه]\s*(?:التشغيل)?|المرحل[ةه]|التشغيل)|cycle\s*time|cycle)\s*(?:حوالي|حوالى|تقريباً|تقريبا|:|=|is|of)?\s*(\d{1,4}(?:\.\d+)?)\s*(?:ثاني[ةه]|ثوان|sec|s\b)?/i,
  ]);
  const derivedCycleSec = Number(Math.max(5, Math.min(300, (netShiftSec / targetDailyUnits) * 0.94)).toFixed(1));
  const cycleTimeSec = explicitCycleSec ?? derivedCycleSec;

  // 4. Scrap %
  const totalLineScrapPct =
    extractNumberBeforeOrAfter(scopedText, [
      /(?:الهالك|هالك|تالف|scrap|defect)\D{0,15}(\d{1,2}(?:\.\d+)?)\s*%?/i,
      /(\d{1,2}(?:\.\d+)?)\s*%\s*(?:هالك|تالف|scrap|defect)/i,
    ]) ?? 1.0;

  // 5. Breakdown level
  let breakdownLevel: AiLineBlueprint['breakdownLevel'] = 'low';
  if (/بدون\s*أعطال|صفر\s*أعطال|no\s*breakdowns?|zero\s*downtime/i.test(scopedText)) {
    breakdownLevel = 'none';
  } else if (/أعطال\s*(?:بسيط[ةه]|قليل[ةه]|خفيف[ةه]|نادر[ةه])|low\s*breakdowns?|minimal\s*downtime/i.test(scopedText)) {
    breakdownLevel = 'low';
  } else if (/أعطال\s*(?:كتير[ةه]|كثير[ةه]|عالي[ةه]|متكرر[ةه])|high\s*breakdowns?|frequent\s*downtime/i.test(scopedText)) {
    breakdownLevel = 'high';
  } else if (/أعطال|breakdown|downtime/i.test(scopedText)) {
    breakdownLevel = 'medium';
  }

  // 6. Conveyor between machines & length
  const hasConveyors = /سير|سيور|ناقل|conveyor|belt/i.test(scopedText);
  const conveyorLenM =
    extractNumberBeforeOrAfter(scopedText, [
      /(?:سير|ناقل|conveyor|belt)[^.,،\n]{0,35}?(?:طول[هة]?\s*)?(\d{1,2}(?:\.\d+)?)\s*(?:متر|م\b|m\b|meters?)/i,
      /(\d{1,2}(?:\.\d+)?)\s*(?:متر|m\b|meters?)\s*(?:سير|conveyor|belt)/i,
    ]) ?? (hasConveyors ? 3.0 : 0);

  // 7. Cart / pallet batching (e.g., "40 كابينة في العربية")
  const dispatchCartCapacity = extractNumberBeforeOrAfter(scopedText, [
    /(\d{1,3})\s*(?:كابين[ةه]|وحد[ةه]|قطع[ةه]|كرتون[ةه]|units?|cabinets?)\s*(?:في|ب|لكل|per|\/)\s*(?:العربي[ةه]|عربي[ةه]|البالت[ةه]|بالت[ةه]|cart|trolley|pallet)/i,
    /(?:عربي[ةه]|عربيات|بالت[ةه]|cart|pallet)[^.,،\n]{0,25}?(\d{1,3})\s*(?:كابين[ةه]|وحد[ةه]|قطع[ةه]|units?|cabinets?)/i,
  ]);

  // 8. Model changeover duration (e.g., "ساعة علشان أغير جميع البارات النحاس" / "60 min changeover")
  let totalModelChangeoverMin = 0;
  const hasChangeoverCue =
    /تغيير\s*(?:من\s*)?موديل|أغير|تغيير\s*البارات|بارات\s*النحاس|changeover|model\s*switch|setup\s*time/i.test(
      scopedText
    );
  if (hasChangeoverCue) {
    const coMin = extractNumberBeforeOrAfter(scopedText, [
      /(?:تغيير|أغير|changeover|setup)[^.,،\n]{0,30}?(\d{1,3})\s*(?:دقيق[ةه]|دقائق|min|minutes?)/i,
      /(\d{1,3})\s*(?:دقيق[ةه]|دقائق|min)\s*(?:تغيير|changeover|setup)/i,
    ]);
    const coHours = extractNumberBeforeOrAfter(scopedText, [
      /(?:تغيير|أغير|بحتاج|تستغرق|changeover|setup)[^.,،\n]{0,25}?(\d{1,2}(?:\.\d+)?)\s*(?:ساع[ةه]|ساعات|hours?|hr)/i,
    ]);
    if (coMin) totalModelChangeoverMin = coMin;
    else if (coHours) totalModelChangeoverMin = Math.round(coHours * 60);
    else if (/ساع[ةه]|1\s*hour|an\s*hour/i.test(scopedText)) totalModelChangeoverMin = 60;
    else totalModelChangeoverMin = 30;
  }

  // 9. Detect stations & exceptions (e.g., "ماعدا ماكينة 5 و 7")
  const noSheetIndices = new Set<number>();
  const exceptMatch = scopedText.match(
    /(?:ماعدا|عدا|إلا|باستثناء|except|excluding)[^.,،\n]{0,60}/i
  );
  if (exceptMatch) {
    const nums = [...exceptMatch[0].matchAll(/\b(\d{1,2})\b/g)].map((m) => Number(m[1]));
    for (const n of nums) noSheetIndices.add(n);
  }
  const everyStageAddsSheet =
    /كل\s*مرحل[ةه][^.,،\n]{0,35}(?:صاج|خام|جزء)|each\s*stage\s*adds|adds?\s*new\s*sheet/i.test(
      scopedText
    );

  const stations: AiBlueprintStation[] = [];

  // Press brake / bending / stamping
  const pressCount =
    extractNumberBeforeOrAfter(scopedText, [
      /(\d{1,2})\s*(?:تناي[ةه]|مكبس|مكابس|press(?:es)?|press\s*brake|bending)/i,
      /(?:تناي[ةه]|مكبس|press\s*brake)\s*(?:واحد[ةه]|1)/i,
    ]) ?? (/تناي[ةه]|مكبس|press\s*brake|bending/i.test(scopedText) ? 1 : 0);

  for (let p = 1; p <= Math.min(4, pressCount); p++) {
    stations.push({
      name: pressCount > 1 ? `Sheet Bending #${p} (تناية صاج ${p})` : 'Sheet Bending (تناية الصاج)',
      role: 'press',
      cycleTimeSec,
      addsRawMaterial: true,
      conveyorAfterLengthM: hasConveyors ? Math.min(2.0, conveyorLenM) : 0,
    });
  }

  // Welding machines
  const welderCount =
    extractNumberBeforeOrAfter(scopedText, [
      /(\d{1,2})\s*(?:ماكين[ةه]|ماكينات|مكن[ةه]|مكنات)?\s*(?:لحام|spot\s*weld|welders?|welding\s*machines?)/i,
      /(?:لحام|welders?|welding)\D{0,10}(\d{1,2})/i,
    ]) ?? (/لحام|welding|welder/i.test(scopedText) ? 4 : 0);

  for (let w = 1; w <= Math.min(14, welderCount); w++) {
    const isFinishOnly = noSheetIndices.has(w);
    const addsMat = isFinishOnly ? false : everyStageAddsSheet || true;
    stations.push({
      name: isFinishOnly
        ? `Welder ${w} (Finish Weld / تكميل لحام ${w})`
        : `Welder ${w} (+Sheet / لحام ${w})`,
      role: 'welder',
      cycleTimeSec,
      addsRawMaterial: addsMat,
      isFinishOnly,
      conveyorAfterLengthM:
        w < welderCount
          ? conveyorLenM > 0
            ? conveyorLenM
            : 0
          : hasConveyors
          ? Math.min(2.0, conveyorLenM)
          : 0,
    });
  }

  // CNC / Machining stations
  const cncCount =
    extractNumberBeforeOrAfter(scopedText, [
      /(\d{1,2})\s*(?:ماكين[ةه]|ماكينات)?\s*(?:cnc|مخرط[ةه]|فريز[ةه]|خراط[ةه]|تشغيل\s*معادن)/i,
    ]) ?? (/cnc|مخرط[ةه]|فريز[ةه]/i.test(scopedText) ? 2 : 0);

  for (let c = 1; c <= Math.min(8, cncCount); c++) {
    stations.push({
      name: `CNC Machining #${c} (تشغيل CNC ${c})`,
      role: 'cnc',
      cycleTimeSec,
      addsRawMaterial: c === 1,
      conveyorAfterLengthM: conveyorLenM > 0 ? conveyorLenM : 0,
    });
  }

  // Assembly stations
  const asmCount =
    extractNumberBeforeOrAfter(scopedText, [
      /(\d{1,2})\s*(?:محط[ةه]|محطات|مرحل[ةه]|مراحل)?\s*(?:تجميع|assembly|workstations?)/i,
    ]) ?? (/تجميع|assembly/i.test(scopedText) && stations.length === 0 ? 4 : 0);

  for (let a = 1; a <= Math.min(10, asmCount); a++) {
    stations.push({
      name: `Assembly Station #${a} (محطة تجميع ${a})`,
      role: 'assembly',
      cycleTimeSec,
      addsRawMaterial: a === 1,
      conveyorAfterLengthM: conveyorLenM > 0 ? conveyorLenM : 0,
    });
  }

  // Inspection / QC
  if (/فحص|جود[ةه]|اختبار|inspection|quality|qc\b|test/i.test(scopedText)) {
    stations.push({
      name: 'Quality Inspection (فحص وجودة)',
      role: 'inspection',
      cycleTimeSec,
      addsRawMaterial: false,
      conveyorAfterLengthM: conveyorLenM > 0 ? Math.min(2.0, conveyorLenM) : 0,
    });
  }

  // Finishing / Sanding / Grinding
  if (/فينش|صنفر[ةه]|تجليخ|تشطيب|grinding|sanding|finishing|polish/i.test(scopedText)) {
    stations.push({
      name: 'Grinding & Finishing (فينش وصنفرة)',
      role: 'finishing',
      cycleTimeSec,
      addsRawMaterial: false,
      conveyorAfterLengthM: 0,
    });
  }

  // Packaging
  if (/تغليف|تعبئ[ةه]|packaging|packing/i.test(scopedText)) {
    stations.push({
      name: 'Final Packaging (التعبئة والتغليف)',
      role: 'packaging',
      cycleTimeSec,
      addsRawMaterial: true,
      conveyorAfterLengthM: 0,
    });
  }

  // Fallback if user only gave a generic station count ("خط من 6 مراحل")
  if (stations.length === 0) {
    const genericCount =
      extractNumberBeforeOrAfter(scopedText, [
        /(\d{1,2})\s*(?:مراحل|مرحل[ةه]|محطات|محط[ةه]|ماكينات|ماكين[ةه]|stages?|stations?|machines?)/i,
      ]) ?? 5;
    const clamped = Math.max(2, Math.min(12, genericCount));
    for (let i = 1; i <= clamped; i++) {
      stations.push({
        name: `Stage ${i} (مرحلة ${i})`,
        role: i === clamped ? 'packaging' : i === clamped - 1 ? 'inspection' : 'assembly',
        cycleTimeSec,
        addsRawMaterial: i === 1,
        conveyorAfterLengthM: i < clamped ? (conveyorLenM > 0 ? conveyorLenM : 2.0) : 0,
      });
    }
  }

  // Cart / Pallet batch loading at the end
  if (dispatchCartCapacity && dispatchCartCapacity > 1) {
    // Ensure station immediately before Cart Loading connects directly (no redundant belt)
    if (stations.length > 0) {
      stations[stations.length - 1].conveyorAfterLengthM = 0;
    }
    stations.push({
      name: `Cart Loading ${dispatchCartCapacity}/Cart (رصّ العربيات ${dispatchCartCapacity})`,
      role: 'cart_loading',
      cycleTimeSec: Math.max(40, dispatchCartCapacity * 4),
      addsRawMaterial: false,
      batchSize: dispatchCartCapacity,
      batchMode: 'collect_batch',
      batchTransferTimeSec: 60,
      conveyorAfterLengthM: 0,
    });
  } else if (stations.length > 0) {
    stations[stations.length - 1].conveyorAfterLengthM = 0;
  }

  const changeoverTargetRoles: AiStationRole[] =
    welderCount > 0 && /نحاس|لحام|بار|weld|electrode/i.test(scopedText)
      ? ['welder']
      : welderCount > 0
      ? ['welder']
      : ['cnc', 'press', 'assembly'];

  return {
    projectName: `${product.productName.split('(')[0].trim()} Line (${targetDailyUnits}/day · ${shiftDurationHours}h)`,
    factoryName: 'AI Generated Production Hall',
    industryType: product.industryType,
    description: prompt.trim().slice(0, 320),
    productName: product.productName,
    productCode: product.productCode,
    productDimensionsM: product.dims,
    productWeightKg: product.weightKg,
    targetDailyUnits,
    shiftDurationHours,
    breakDurationMin,
    totalLineScrapPct,
    enableBreakdowns: breakdownLevel !== 'none',
    breakdownLevel,
    processingCv: breakdownLevel === 'none' ? 0 : 0.05,
    dispatchCartCapacity,
    secondModelName: totalModelChangeoverMin > 0 ? `${product.productName.split('(')[0].trim()} Model B` : undefined,
    totalModelChangeoverMin: totalModelChangeoverMin > 0 ? totalModelChangeoverMin : undefined,
    changeoverTargetRoles,
    stations,
  };
}

const GEMINI_SYSTEM_PROMPT = `You are a Principal Industrial Engineer and Discrete-Event Simulation Architect for MK LineSim.
Convert the user's natural-language factory description (Arabic, Egyptian Arabic, or English) into a STRICT JSON object matching this exact TypeScript interface (return ONLY raw JSON, no markdown):

{
  "projectName": string,
  "factoryName": string,
  "industryType": string,
  "description": string,
  "productName": string,
  "productCode": string,
  "productDimensionsM": { "length": number, "width": number, "height": number },
  "productWeightKg": number,
  "targetDailyUnits": number,
  "shiftDurationHours": number,
  "breakDurationMin": number,
  "totalLineScrapPct": number,
  "enableBreakdowns": boolean,
  "breakdownLevel": "none" | "low" | "medium" | "high",
  "processingCv": number,
  "dispatchCartCapacity": number | undefined,
  "secondModelName": string | undefined,
  "totalModelChangeoverMin": number | undefined,
  "changeoverTargetRoles": Array<"press"|"welder"|"cnc"|"assembly"|"inspection"|"finishing"|"packaging"|"paint"|"cart_loading">,
  "stations": Array<{
    "name": string,
    "role": "press"|"welder"|"cnc"|"assembly"|"inspection"|"finishing"|"packaging"|"paint"|"cart_loading",
    "cycleTimeSec": number,
    "addsRawMaterial": boolean,
    "isFinishOnly": boolean,
    "batchSize": number | undefined,
    "batchMode": "single" | "collect_batch" | undefined,
    "batchTransferTimeSec": number | undefined,
    "conveyorAfterLengthM": number,
    "conveyorSpeedMps": number | undefined
  }>
}

Rules:
1. Ignore departments explicitly marked outside scope (e.g. "خارج الدراسة" or "outside scope").
2. If the user says base shift is 8h but they run 12h with overtime to achieve the daily target, set shiftDurationHours = 12 and breakDurationMin = 45.
3. For 28L microwave cabinets use realistic outer dimensions { length: 0.513, width: 0.41, height: 0.307 }.
4. If the user specifies stations that do NOT add raw sheet/parts (e.g. finish-weld only on machines 5 and 7), set addsRawMaterial = false and isFinishOnly = true on those exact stations, and addsRawMaterial = true on the others.
5. If units are stacked onto wheeled carts or pallets (e.g., 40 per cart), add a final station with role "cart_loading", batchMode "collect_batch", batchSize = 40, batchTransferTimeSec = 60, and set dispatchCartCapacity = 40.
6. If the user mentions model changeover time (e.g., 1 hour = 60 min to swap red copper welding bars across welding machines), set totalModelChangeoverMin = 60, secondModelName = "Model B", and changeoverTargetRoles = ["welder"].
7. Never invent impossible numbers: cycleTimeSec > 0, conveyorAfterLengthM = 0 on the final station, totalLineScrapPct in percent (e.g. 0.5 for 0.5%).`;

function sanitizeGeminiBlueprint(raw: Partial<AiLineBlueprint>, fallback: AiLineBlueprint): AiLineBlueprint {
  const validRoles = new Set<AiStationRole>([
    'press',
    'welder',
    'cnc',
    'assembly',
    'inspection',
    'finishing',
    'packaging',
    'paint',
    'cart_loading',
  ]);
  const stations: AiBlueprintStation[] =
    Array.isArray(raw.stations) && raw.stations.length > 0
      ? raw.stations.map((s, idx) => ({
          name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : `Stage ${idx + 1}`,
          role: validRoles.has(s.role as AiStationRole) ? (s.role as AiStationRole) : 'assembly',
          cycleTimeSec: Number(s.cycleTimeSec) > 0 ? Number(s.cycleTimeSec) : fallback.stations[0]?.cycleTimeSec || 30,
          addsRawMaterial: Boolean(s.addsRawMaterial),
          isFinishOnly: Boolean(s.isFinishOnly),
          batchSize: Number(s.batchSize) > 1 ? Math.round(Number(s.batchSize)) : undefined,
          batchMode: s.batchMode === 'collect_batch' ? 'collect_batch' : 'single',
          batchTransferTimeSec: Number(s.batchTransferTimeSec) > 0 ? Number(s.batchTransferTimeSec) : undefined,
          conveyorAfterLengthM:
            idx === raw.stations!.length - 1
              ? 0
              : Math.max(0, Number(s.conveyorAfterLengthM) || 0),
          conveyorSpeedMps: Number(s.conveyorSpeedMps) > 0 ? Number(s.conveyorSpeedMps) : 0.25,
        }))
      : fallback.stations;

  return {
    projectName: typeof raw.projectName === 'string' && raw.projectName.trim() ? raw.projectName.trim() : fallback.projectName,
    factoryName: typeof raw.factoryName === 'string' && raw.factoryName.trim() ? raw.factoryName.trim() : fallback.factoryName,
    industryType: typeof raw.industryType === 'string' && raw.industryType.trim() ? raw.industryType.trim() : fallback.industryType,
    description: typeof raw.description === 'string' && raw.description.trim() ? raw.description.trim() : fallback.description,
    productName: typeof raw.productName === 'string' && raw.productName.trim() ? raw.productName.trim() : fallback.productName,
    productCode: typeof raw.productCode === 'string' && raw.productCode.trim() ? raw.productCode.trim() : fallback.productCode,
    productDimensionsM: {
      length: Number(raw.productDimensionsM?.length) > 0 ? Number(raw.productDimensionsM!.length) : fallback.productDimensionsM.length,
      width: Number(raw.productDimensionsM?.width) > 0 ? Number(raw.productDimensionsM!.width) : fallback.productDimensionsM.width,
      height: Number(raw.productDimensionsM?.height) > 0 ? Number(raw.productDimensionsM!.height) : fallback.productDimensionsM.height,
    },
    productWeightKg: Number(raw.productWeightKg) > 0 ? Number(raw.productWeightKg) : fallback.productWeightKg,
    targetDailyUnits: Number(raw.targetDailyUnits) > 0 ? Math.round(Number(raw.targetDailyUnits)) : fallback.targetDailyUnits,
    shiftDurationHours: Number(raw.shiftDurationHours) > 0 ? Number(raw.shiftDurationHours) : fallback.shiftDurationHours,
    breakDurationMin: Number.isFinite(Number(raw.breakDurationMin)) ? Number(raw.breakDurationMin) : fallback.breakDurationMin,
    totalLineScrapPct: Number.isFinite(Number(raw.totalLineScrapPct)) ? Number(raw.totalLineScrapPct) : fallback.totalLineScrapPct,
    enableBreakdowns: raw.enableBreakdowns !== undefined ? Boolean(raw.enableBreakdowns) : fallback.enableBreakdowns,
    breakdownLevel:
      raw.breakdownLevel === 'none' ||
      raw.breakdownLevel === 'low' ||
      raw.breakdownLevel === 'medium' ||
      raw.breakdownLevel === 'high'
        ? raw.breakdownLevel
        : fallback.breakdownLevel,
    processingCv: Number.isFinite(Number(raw.processingCv)) ? Number(raw.processingCv) : fallback.processingCv,
    dispatchCartCapacity:
      Number(raw.dispatchCartCapacity) > 1 ? Math.round(Number(raw.dispatchCartCapacity)) : fallback.dispatchCartCapacity,
    secondModelName: typeof raw.secondModelName === 'string' && raw.secondModelName.trim() ? raw.secondModelName.trim() : fallback.secondModelName,
    totalModelChangeoverMin:
      Number(raw.totalModelChangeoverMin) > 0 ? Number(raw.totalModelChangeoverMin) : fallback.totalModelChangeoverMin,
    changeoverTargetRoles:
      Array.isArray(raw.changeoverTargetRoles) && raw.changeoverTargetRoles.length > 0
        ? (raw.changeoverTargetRoles.filter((r) => validRoles.has(r as AiStationRole)) as AiStationRole[])
        : fallback.changeoverTargetRoles,
    stations,
  };
}

export async function generateBlueprintWithGemini(
  prompt: string,
  apiKey: string,
  model = 'gemini-2.5-flash'
): Promise<AiLineBlueprint> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('Missing Gemini API key.');
  }
  const fallback = parsePromptOfflineToBlueprint(prompt);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(trimmedKey)}`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: GEMINI_SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.15,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Gemini API HTTP ${resp.status}: ${errText.slice(0, 180) || resp.statusText}`);
  }

  const payload = (await resp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned) as Partial<AiLineBlueprint>;
  return sanitizeGeminiBlueprint(parsed, fallback);
}

function summarizeHighlights(bp: AiLineBlueprint) {
  const convCount = bp.stations.filter((s) => (s.conveyorAfterLengthM ?? 0) > 0).length;
  const rackCount = bp.stations.filter((s) => s.addsRawMaterial).length;
  const finishOnlyCount = bp.stations.filter((s) => s.isFinishOnly).length;
  const en: string[] = [
    `${bp.stations.length} stages · ${convCount} inter-stage conveyors · ${rackCount} material staging racks`,
    `Shift: ${bp.shiftDurationHours}h (${bp.breakDurationMin}m break) · Target: ${bp.targetDailyUnits.toLocaleString()} units/day`,
    `Scrap: ${bp.totalLineScrapPct}% · Breakdowns: ${bp.breakdownLevel}`,
  ];
  const ar: string[] = [
    `${bp.stations.length} مراحل · ${convCount} سيور بين الماكينات · ${rackCount} راكات خامات${finishOnlyCount > 0 ? ` (${finishOnlyCount} محطات تكميل بدون خامة جديدة)` : ''}`,
    `الوردية: ${bp.shiftDurationHours} ساعة (بريك ${bp.breakDurationMin} د) · الهدف: ${bp.targetDailyUnits.toLocaleString()} وحدة/يوم`,
    `الهالك: ${bp.totalLineScrapPct}% · مستوى الأعطال: ${bp.breakdownLevel === 'low' ? 'بسيطة' : bp.breakdownLevel === 'none' ? 'بدون' : bp.breakdownLevel === 'high' ? 'مرتفعة' : 'متوسطة'}`,
  ];
  if (bp.dispatchCartCapacity && bp.dispatchCartCapacity > 1) {
    en.push(`Cart/Pallet batching: ${bp.dispatchCartCapacity} units per cart (+2 transfer carts)`);
    ar.push(`رصّ العربيات: ${bp.dispatchCartCapacity} وحدة لكل عربية (+ عربيتين نقل)`);
  }
  if (bp.totalModelChangeoverMin && bp.totalModelChangeoverMin > 0) {
    en.push(`Model changeover: ${bp.totalModelChangeoverMin} min across ${bp.changeoverTargetRoles?.join(', ') || 'machines'} (Model A ↔ Model B)`);
    ar.push(`تغيير الموديل: ${bp.totalModelChangeoverMin} دقيقة بين موديل A و B (مضبوطة في Changeover Matrix)`);
  }
  return { en, ar };
}

export async function generateFactoryFromPrompt(params: {
  prompt: string;
  mode: AiEngineMode;
  apiKey?: string;
  model?: string;
}): Promise<AiGenerationOutcome> {
  let blueprint: AiLineBlueprint;
  let engineUsed: AiEngineMode = params.mode;
  let modelUsed: string | undefined;
  let warningNote: string | undefined;

  if (params.mode === 'gemini_api' && params.apiKey?.trim()) {
    try {
      modelUsed = params.model || 'gemini-2.5-flash';
      blueprint = await generateBlueprintWithGemini(params.prompt, params.apiKey, modelUsed);
    } catch (err) {
      // Graceful fallback to built-in offline smart parser so the user is never blocked
      blueprint = parsePromptOfflineToBlueprint(params.prompt);
      engineUsed = 'offline_smart';
      warningNote = err instanceof Error ? err.message : 'Gemini API unreachable; used Built-In Smart Engine.';
    }
  } else {
    blueprint = parsePromptOfflineToBlueprint(params.prompt);
    engineUsed = 'offline_smart';
  }

  const project = compileBlueprintToProject(blueprint);
  const highlights = summarizeHighlights(blueprint);

  return {
    blueprint,
    project,
    engineUsed,
    modelUsed,
    parsedHighlightsEn: highlights.en,
    parsedHighlightsAr: highlights.ar,
    warningNote,
  };
}

export function buildExecutiveConsultingVerdict(
  bp: AiLineBlueprint,
  result: SimulationResult,
  isAr: boolean
): string {
  const k = result.kpis;
  const gap = k.goodUnits - bp.targetDailyUnits;
  const coMin = Math.round((k.totalChangeoverTimeSec ?? 0) / 60);
  const bn = k.bottleneckStageName || '-';
  const oee = (k.oeePct ?? 0).toFixed(1);

  if (isAr) {
    const parts = [
      `الإنتاج الفعلي المتوقع: ${k.goodUnits.toLocaleString()} وحدة (الهدف ${bp.targetDailyUnits.toLocaleString()} — ${gap >= 0 ? `تحقق الهدف بفائض +${gap}` : `عجز ${Math.abs(gap)} وحدة`}) بكفاءة OEE = ${oee}%.`,
      `نقطة الخنق الحالية: ${bn}.`,
    ];
    if (coMin >= 20) {
      parts.push(
        `تغيير الموديل استهلك ${coMin} دقيقة — تطبيق SMED (قواعد فك سريع + فريق تبديل متوازي) لتقليصه لـ 15 دقيقة يسترجع جزءاً كبيراً من العجز فوراً.`
      );
    } else if (gap < 0) {
      parts.push(
        `لتعويض العجز، راجع تبويب Decision Lab (Monte Carlo + TOC Optimizer) لمقارنة تقليل زمن الدورة أو زيادة الوردية.`
      );
    }
    return parts.join(' ');
  }

  const parts = [
    `Simulated good output: ${k.goodUnits.toLocaleString()} units (target ${bp.targetDailyUnits.toLocaleString()} — ${gap >= 0 ? `+${gap} surplus` : `${Math.abs(gap)} unit shortfall`}) at ${oee}% OEE.`,
    `Active bottleneck: ${bn}.`,
  ];
  if (coMin >= 20) {
    parts.push(
      `Model changeover consumed ${coMin} min — applying SMED quick-change fixtures to cut changeover to ~15 min recovers most of the lost shift capacity.`
    );
  } else if (gap < 0) {
    parts.push(
      `Open Decision Lab (Monte Carlo & TOC Optimizer) to compare cycle-time Kaizen vs. overtime or buffer tuning.`
    );
  }
  return parts.join(' ');
}
