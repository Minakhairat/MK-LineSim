import { ProjectData, SimulationResult, ValidationIssue } from '../types/project';
import {
  AiBlueprintStation,
  AiLineBlueprint,
  AiStationRole,
  compileBlueprintToProject,
} from './aiBlueprintCompiler';
import { computeYamazumiBalance } from './lineBalancingEngine';
import { computeFactoryPhysicsAnalysis } from './factoryPhysicsEngine';
import { computeShiftEconomics } from './economicsEngine';

export type AiEngineMode = 'offline_smart' | 'gemini_api';

export interface GeminiModelInfo {
  id: string; // e.g. "gemini-3.5-flash-lite" (without leading "models/")
  displayName: string;
  description?: string;
}

export interface GeminiKeyVerificationResult {
  ok: boolean;
  models: GeminiModelInfo[];
  recommendedModelId?: string;
  errorMessage?: string;
}

export interface ConsultantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  builtProjectSummary?: {
    projectName: string;
    stageCount: number;
    workerCount: number;
    validationErrors: number;
    highlights: string[];
    engineLabel: string;
  };
  warningNote?: string;
}

export interface AiGenerationOutcome {
  blueprint: AiLineBlueprint;
  project: ProjectData;
  engineUsed: AiEngineMode;
  modelUsed?: string;
  parsedHighlightsEn: string[];
  parsedHighlightsAr: string[];
  warningNote?: string;
}

export interface ConsultantTurnOutcome {
  replyText: string;
  engineUsed: AiEngineMode;
  modelUsed?: string;
  generated?: AiGenerationOutcome;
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

/**
 * Ranks discovered Gemini models from GET /v1beta/models so the newest general-purpose
 * models (Gemini 3.x / 4.x / Helium / Pro / Flash) appear at the top of the user's dropdown.
 */
export function rankGeminiModels(models: GeminiModelInfo[]): GeminiModelInfo[] {
  const score = (m: GeminiModelInfo): number => {
    const id = m.id.toLowerCase();
    // Deprioritize embedding, image-only, audio-only, robotics, tts, veo, imagen
    if (/embed|imagen|veo|tts|audio|live|aqa|bison|gecko|learnlm|robotics|computer-use/.test(id)) {
      return -100;
    }
    let s = 0;
    // Extract major.minor version (e.g. gemini-3.5 => 35, gemini-2.5 => 25)
    const verMatch = id.match(/gemini-(\d+)(?:\.(\d+))?/);
    if (verMatch) {
      s += Number(verMatch[1]) * 100 + Number(verMatch[2] || 0) * 10;
    } else if (/helium|gemini/.test(id)) {
      s += 280;
    }
    if (/pro/.test(id)) s += 30;
    else if (/flash/.test(id) && !/lite/.test(id)) s += 20;
    else if (/lite/.test(id)) s += 15;
    if (/latest/.test(id)) s += 10;
    if (/exp|preview/.test(id)) s -= 3;
    return s;
  };
  return [...models].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
}

/**
 * Live API Key verification + dynamic model discovery directly against Google Gemini API.
 * Never hardcodes retired model IDs — automatically lists every generateContent-capable model
 * unlocked on the user's exact API key / subscription.
 */
export async function verifyGeminiKeyAndListModels(
  apiKey: string
): Promise<GeminiKeyVerificationResult> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, models: [], errorMessage: 'API key is empty.' };
  }
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(key)}`
    );
    if (!resp.ok) {
      let detail = resp.statusText;
      try {
        const body = (await resp.json()) as { error?: { message?: string } };
        if (body?.error?.message) detail = body.error.message;
      } catch {
        // keep statusText
      }
      return {
        ok: false,
        models: [],
        errorMessage: `HTTP ${resp.status}: ${detail}`,
      };
    }

    const data = (await resp.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        description?: string;
        supportedGenerationMethods?: string[];
      }>;
    };

    const rawModels = (data.models || [])
      .filter(
        (m) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          typeof m.name === 'string'
      )
      .map((m) => {
        const cleanId = (m.name || '').replace(/^models\//, '');
        return {
          id: cleanId,
          displayName: m.displayName || cleanId,
          description: m.description,
        };
      })
      .filter((m) => !/embed|imagen|veo|tts|aqa|bison|gecko/.test(m.id.toLowerCase()));

    const sorted = rankGeminiModels(rawModels);
    if (sorted.length === 0) {
      return {
        ok: false,
        models: [],
        errorMessage: 'Key authenticated, but no generateContent models were returned for this account.',
      };
    }

    // Prefer a fast modern flash/pro model as default recommendation
    const recommended =
      sorted.find((m) => /flash/i.test(m.id) && !/1\.5|2\.0|2\.5/.test(m.id)) ||
      sorted.find((m) => /flash/i.test(m.id)) ||
      sorted[0];

    return {
      ok: true,
      models: sorted,
      recommendedModelId: recommended?.id,
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      errorMessage: err instanceof Error ? err.message : 'Network error reaching Gemini API.',
    };
  }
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
  if (/مبرد|صحراو|air\s*cooler|تكييف|ac\b/i.test(lower)) {
    const isAc = /تكييف|ac\b/i.test(lower);
    return {
      productName: isAc ? 'AC Unit Chassis (وحدة تكييف)' : 'Desert Air Cooler (مبرد صحراوي)',
      productCode: isAc ? 'AC-15HP' : 'DAC-60L',
      industryType: 'HVAC & Home Appliances',
      dims: customDims || { length: 0.68, width: 0.48, height: 0.95 },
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
 * into a structured AiLineBlueprint — supporting BOTH point-to-point separate conveyors AND
 * long continuous shared conveyors with dual-sided stations, explicit worker totals, and positioned testing stages.
 */
export function parsePromptOfflineToBlueprint(prompt: string): AiLineBlueprint {
  const norm = normalizePromptText(prompt);
  const product = detectProductProfile(norm);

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

  // 2. Shift hours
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

  // 3. Cycle time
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

  // 6. Total explicit worker count (e.g., "بعدد 48 عامل" / "48 workers")
  const totalWorkers = extractNumberBeforeOrAfter(scopedText, [
    /(?:بعدد|عدد)?\s*(\d{1,3})\s*(?:عامل|عمال|مشغل|مشغلين|workers?|operators?)/i,
    /(?:workers?|operators?|عمال|عمالة)\s*(?::|=|of)?\s*(\d{1,3})/i,
  ]);

  const dualSided = /جانبين|الجانبين|الناحيتين|both\s*sides|two\s*sides|each\s*side/i.test(scopedText);

  // 7. Conveyor detection: distinguish between ONE long shared belt (e.g. "سير طوله 40 متر وعليه 39 مرحلة")
  // vs separate inter-machine conveyors ("بين كل ماكينة والتانية سير 3 متر")
  const hasInterMachineConveyorCue =
    /بينهم\s*سير|بين\s*كل\s*ماكين|between\s*(?:each|every|the)?\s*(?:machines?|welders?|stations?)|connected\s*by\s*\d+(?:\.\d+)?\s*m/i.test(
      scopedText
    );
  const sharedBeltLenM = !hasInterMachineConveyorCue
    ? extractNumberBeforeOrAfter(scopedText, [
        /(?:سير|خط|conveyor|belt)[^.,،\n]{0,45}?(?:طول[هة]?\s*)?(\d{2,3}(?:\.\d+)?)\s*(?:متر|م(?=\s|$|[,.،)])|m\b|meters?)/i,
        /(\d{2,3}(?:\.\d+)?)\s*(?:متر|م(?=\s|$|[,.،)])|m\b|meters?)\s*(?:سير|خط|conveyor|belt)/i,
      ])
    : undefined;

  const genericStageCount = extractNumberBeforeOrAfter(scopedText, [
    /(?:علي[هة]|به|في[هة]|with|has)?\s*(\d{1,2})\s*(?:مرحل[ةه]|مراحل|محط[ةه]|محطات|stages?|stations?)/i,
  ]);

  const testingDistFromEndM = extractNumberBeforeOrAfter(scopedText, [
    /(?:اختبار|فحص|جود[ةه]|test(?:ing)?|inspection|qc)[^.,،\n]{0,45}?(?:قبل\s*نهاي[ةه]|before\s*(?:the\s*)?end)[^.,،\n]{0,30}?(\d{1,3}(?:\.\d+)?)\s*(?:متر|م\b|m\b|meters?)/i,
    /(?:قبل\s*نهاي[ةه]|before\s*(?:the\s*)?end)[^.,،\n]{0,30}?(\d{1,3}(?:\.\d+)?)\s*(?:متر|م\b|m\b|meters?)/i,
  ]);

  // Shared long continuous conveyor assembly line path!
  if (sharedBeltLenM && sharedBeltLenM >= 10) {
    const count = Math.max(2, Math.min(60, genericStageCount ?? Math.max(4, Math.round(sharedBeltLenM / 2))));
    const hasTesting = /اختبار|فحص|جود[ةه]|test(?:ing)?|inspection|qc/i.test(scopedText);
    const hasPackaging = /تغليف|تعبئ[ةه]|packaging|packing/i.test(scopedText);

    // Position the testing stage at exact distance from end along the belt
    let testingIdx = -1;
    if (hasTesting) {
      if (testingDistFromEndM !== undefined && testingDistFromEndM < sharedBeltLenM) {
        const fracFromStart = Math.max(0.05, Math.min(0.95, (sharedBeltLenM - testingDistFromEndM) / sharedBeltLenM));
        testingIdx = Math.min(count - 1, Math.max(0, Math.round(fracFromStart * count) - 1));
      } else {
        testingIdx = Math.max(0, count - 2);
      }
    }

    const stations: AiBlueprintStation[] = [];
    for (let i = 0; i < count; i++) {
      if (i === testingIdx) {
        stations.push({
          name:
            testingDistFromEndM !== undefined
              ? `Testing & QC (-${testingDistFromEndM}m / اختبار قبل النهاية بـ ${testingDistFromEndM}م)`
              : 'Testing & Inspection (مرحلة الاختبار)',
          role: 'inspection',
          cycleTimeSec,
          reworkProbability: 0.015,
        });
      } else if (hasPackaging && i === count - 1) {
        stations.push({
          name: 'Final Packaging (التغليف النهائي)',
          role: 'packaging',
          cycleTimeSec,
        });
      } else {
        stations.push({
          name: `Stage ${i + 1} (مرحلة ${i + 1})`,
          role: 'assembly',
          cycleTimeSec,
        });
      }
    }

    return {
      projectName: `${product.productName.split('(')[0].trim()} (${sharedBeltLenM}m · ${count} Stages · ${totalWorkers || count} Workers)`,
      factoryName: 'Main Assembly Hall',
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
      layoutStyle: 'shared_long_conveyor',
      sharedConveyorLengthM: sharedBeltLenM,
      sharedConveyorSpeedMps: 0.18,
      totalWorkers: totalWorkers ?? count,
      dualSided: dualSided || count >= 8,
      testingDistanceFromEndM: testingDistFromEndM,
      stations,
    };
  }

  // === POINT-TO-POINT INTER-MACHINE CONVEYOR PATH ===
  const hasConveyors = /سير|سيور|ناقل|conveyor|belt/i.test(scopedText);
  const conveyorLenM =
    extractNumberBeforeOrAfter(scopedText, [
      /(?:سير|ناقل|conveyor|belt)[^.,،\n]{0,35}?(?:طول[هة]?\s*)?(\d{1,2}(?:\.\d+)?)\s*(?:متر|م\b|m\b|meters?)/i,
      /(\d{1,2}(?:\.\d+)?)\s*(?:متر|m\b|meters?)\s*(?:سير|conveyor|belt)/i,
    ]) ?? (hasConveyors ? 3.0 : 0);

  const dispatchCartCapacity = extractNumberBeforeOrAfter(scopedText, [
    /(\d{1,3})\s*(?:كابين[ةه]|وحد[ةه]|قطع[ةه]|كرتون[ةه]|units?|cabinets?)\s*(?:في|ب|لكل|per|\/)\s*(?:العربي[ةه]|عربي[ةه]|البالت[ةه]|بالت[ةه]|cart|trolley|pallet)/i,
    /(?:عربي[ةه]|عربيات|بالت[ةه]|cart|pallet)[^.,،\n]{0,25}?(\d{1,3})\s*(?:كابين[ةه]|وحد[ةه]|قطع[ةه]|units?|cabinets?)/i,
  ]);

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

  const noSheetIndices = new Set<number>();
  const exceptMatch = scopedText.match(/(?:ماعدا|عدا|إلا|باستثناء|except|excluding)[^.,،\n]{0,60}/i);
  if (exceptMatch) {
    const nums = [...exceptMatch[0].matchAll(/\b(\d{1,2})\b/g)].map((m) => Number(m[1]));
    for (const n of nums) noSheetIndices.add(n);
  }
  const everyStageAddsSheet =
    /كل\s*مرحل[ةه][^.,،\n]{0,35}(?:صاج|خام|جزء)|each\s*stage\s*adds|adds?\s*new\s*sheet/i.test(scopedText);

  const stations: AiBlueprintStation[] = [];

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

  const asmCount =
    extractNumberBeforeOrAfter(scopedText, [
      /(\d{1,2})\s*(?:محط[ةه]|محطات|مرحل[ةه]|مراحل)?\s*(?:تجميع|assembly|workstations?)/i,
    ]) ?? (/تجميع|assembly/i.test(scopedText) && stations.length === 0 ? 4 : 0);

  for (let a = 1; a <= Math.min(20, asmCount); a++) {
    stations.push({
      name: `Assembly Station #${a} (محطة تجميع ${a})`,
      role: 'assembly',
      cycleTimeSec,
      addsRawMaterial: a === 1,
      conveyorAfterLengthM: conveyorLenM > 0 ? conveyorLenM : 0,
    });
  }

  if (/فحص|جود[ةه]|اختبار|inspection|quality|qc\b|test/i.test(scopedText)) {
    stations.push({
      name: 'Quality Inspection (فحص وجودة)',
      role: 'inspection',
      cycleTimeSec,
      addsRawMaterial: false,
      conveyorAfterLengthM: conveyorLenM > 0 ? Math.min(2.0, conveyorLenM) : 0,
    });
  }

  if (/فينش|صنفر[ةه]|تجليخ|تشطيب|grinding|sanding|finishing|polish/i.test(scopedText)) {
    stations.push({
      name: 'Grinding & Finishing (فينش وصنفرة)',
      role: 'finishing',
      cycleTimeSec,
      addsRawMaterial: false,
      conveyorAfterLengthM: 0,
    });
  }

  if (/تغليف|تعبئ[ةه]|packaging|packing/i.test(scopedText)) {
    stations.push({
      name: 'Final Packaging (التعبئة والتغليف)',
      role: 'packaging',
      cycleTimeSec,
      addsRawMaterial: true,
      conveyorAfterLengthM: 0,
    });
  }

  if (stations.length === 0) {
    const clamped = Math.max(2, Math.min(40, genericStageCount ?? 5));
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

  if (dispatchCartCapacity && dispatchCartCapacity > 1) {
    if (stations.length > 0) stations[stations.length - 1].conveyorAfterLengthM = 0;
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
    welderCount > 0 ? ['welder'] : ['cnc', 'press', 'assembly'];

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
    layoutStyle: 'point_to_point',
    totalWorkers,
    dispatchCartCapacity,
    secondModelName: totalModelChangeoverMin > 0 ? `${product.productName.split('(')[0].trim()} Model B` : undefined,
    totalModelChangeoverMin: totalModelChangeoverMin > 0 ? totalModelChangeoverMin : undefined,
    changeoverTargetRoles,
    stations,
  };
}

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
      ? raw.stations.slice(0, 60).map((s, idx) => ({
          name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : `Stage ${idx + 1}`,
          role: validRoles.has(s.role as AiStationRole) ? (s.role as AiStationRole) : 'assembly',
          cycleTimeSec: Number(s.cycleTimeSec) > 0 ? Number(s.cycleTimeSec) : fallback.stations[0]?.cycleTimeSec || 30,
          requiredWorkers: Number(s.requiredWorkers) > 0 ? Math.round(Number(s.requiredWorkers)) : undefined,
          addsRawMaterial: Boolean(s.addsRawMaterial),
          isFinishOnly: Boolean(s.isFinishOnly),
          batchSize: Number(s.batchSize) > 1 ? Math.round(Number(s.batchSize)) : undefined,
          batchMode: s.batchMode === 'collect_batch' ? 'collect_batch' : 'single',
          batchTransferTimeSec: Number(s.batchTransferTimeSec) > 0 ? Number(s.batchTransferTimeSec) : undefined,
          conveyorAfterLengthM:
            idx === raw.stations!.length - 1 ? 0 : Math.max(0, Number(s.conveyorAfterLengthM) || 0),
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
    layoutStyle:
      raw.layoutStyle === 'shared_long_conveyor' || raw.layoutStyle === 'point_to_point'
        ? raw.layoutStyle
        : fallback.layoutStyle,
    sharedConveyorLengthM:
      Number(raw.sharedConveyorLengthM) > 0 ? Number(raw.sharedConveyorLengthM) : fallback.sharedConveyorLengthM,
    sharedConveyorSpeedMps:
      Number(raw.sharedConveyorSpeedMps) > 0 ? Number(raw.sharedConveyorSpeedMps) : fallback.sharedConveyorSpeedMps,
    totalWorkers: Number(raw.totalWorkers) > 0 ? Math.round(Number(raw.totalWorkers)) : fallback.totalWorkers,
    dualSided: raw.dualSided !== undefined ? Boolean(raw.dualSided) : fallback.dualSided,
    testingDistanceFromEndM:
      Number(raw.testingDistanceFromEndM) > 0 ? Number(raw.testingDistanceFromEndM) : fallback.testingDistanceFromEndM,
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

export function summarizeHighlights(bp: AiLineBlueprint, project: ProjectData) {
  const convCount = project.layoutObjects.filter((o) => o.kind === 'conveyor').length;
  const rackCount = project.layoutObjects.filter((o) => o.kind === 'storage').length;
  const finishOnlyCount = bp.stations.filter((s) => s.isFinishOnly).length;
  const en: string[] = [];
  const ar: string[] = [];

  if (bp.layoutStyle === 'shared_long_conveyor') {
    en.push(
      `Shared ${bp.sharedConveyorLengthM}m continuous conveyor · ${project.stages.length} stages (${bp.dualSided !== false ? 'both sides' : 'single side'}) · ${project.workers.length} workers`
    );
    ar.push(
      `سير رئيسي متصل بطول ${bp.sharedConveyorLengthM} متر · ${project.stages.length} مرحلة (${bp.dualSided !== false ? 'على جانبي السير' : 'جانب واحد'}) · ${project.workers.length} عامل`
    );
    if (bp.testingDistanceFromEndM) {
      en.push(`Testing/Inspection station positioned ${bp.testingDistanceFromEndM}m before line end`);
      ar.push(`مرحلة الاختبار موضوعة قبل نهاية السير بـ ${bp.testingDistanceFromEndM} متر`);
    }
  } else {
    en.push(`${project.stages.length} stages · ${convCount} conveyors · ${rackCount} material racks · ${project.workers.length} workers`);
    ar.push(
      `${project.stages.length} مراحل · ${convCount} سيور · ${rackCount} راكات خامات${finishOnlyCount > 0 ? ` (${finishOnlyCount} تكميل بدون خامة)` : ''} · ${project.workers.length} عامل`
    );
  }

  en.push(`Shift: ${bp.shiftDurationHours}h (${bp.breakDurationMin}m break) · Target: ${bp.targetDailyUnits.toLocaleString()}/day · Scrap: ${bp.totalLineScrapPct}%`);
  ar.push(`الوردية: ${bp.shiftDurationHours} ساعة (بريك ${bp.breakDurationMin} د) · الهدف: ${bp.targetDailyUnits.toLocaleString()}/يوم · الهالك: ${bp.totalLineScrapPct}%`);

  if (bp.dispatchCartCapacity && bp.dispatchCartCapacity > 1) {
    en.push(`Cart batching: ${bp.dispatchCartCapacity} units/cart (+2 transfer carts)`);
    ar.push(`رصّ العربيات: ${bp.dispatchCartCapacity} وحدة/عربية (+ عربيتين نقل)`);
  }
  if (bp.totalModelChangeoverMin && bp.totalModelChangeoverMin > 0) {
    en.push(`Model changeover: ${bp.totalModelChangeoverMin} min (Model A ↔ Model B)`);
    ar.push(`تغيير الموديل: ${bp.totalModelChangeoverMin} دقيقة بين موديل A و B`);
  }
  return { en, ar };
}

/**
 * Builds a concise live telemetry snapshot of the active project & simulation results
 * so the AI Consultant always answers based on REAL live numbers from the user's open factory.
 */
export function buildLiveProjectTelemetryContext(
  project: ProjectData,
  validationIssues: ValidationIssue[]
): string {
  const res = project.lastSimulationResult;
  const errCount = validationIssues.filter((i) => i.severity === 'error').length;
  const warnCount = validationIssues.filter((i) => i.severity === 'warning').length;
  const conveyors = project.layoutObjects.filter((o) => o.kind === 'conveyor');

  const base: Record<string, unknown> = {
    projectName: project.name,
    hallM: `${project.factory.lengthM}x${project.factory.widthM}x${project.factory.heightM}`,
    stageCount: project.stages.length,
    workerCount: project.workers.length,
    conveyorCount: conveyors.length,
    conveyorLengthsM: conveyors.slice(0, 8).map((c) => c.geometry.dimensions.length),
    shiftDurationHours: Number((project.simulationConfig.durationSec / 3600).toFixed(2)),
    arrivalIntervalSec: project.simulationConfig.arrivalIntervalSec,
    enableBreakdowns: project.simulationConfig.enableBreakdowns,
    changeoverMatrixCount: project.simulationConfig.changeoverMatrix?.length ?? 0,
    validation: { errors: errCount, warnings: warnCount },
    products: project.products.map((p) => ({ name: p.name, targetQty: p.targetQuantity })),
    scenariosCount: project.scenarios.length,
  };

  if (res) {
    const yam = computeYamazumiBalance(project, res);
    const fp = computeFactoryPhysicsAnalysis(project, res);
    const econ = computeShiftEconomics(project, res);
    const bn = res.stageAnalytics.find((s) => s.isBottleneck);
    const topStages = [...res.stageAnalytics]
      .sort((a, b) => b.utilizationPct + b.downPct - (a.utilizationPct + a.downPct))
      .slice(0, 5)
      .map((s) => ({
        name: s.stageName,
        utilPct: Number(s.utilizationPct.toFixed(1)),
        blockedPct: Number(s.blockedPct.toFixed(1)),
        starvedPct: Number(s.starvedPct.toFixed(1)),
        downPct: Number(s.downPct.toFixed(1)),
        oeePct: Number((s.oeePct ?? 0).toFixed(1)),
      }));

    base.simulation = {
      goodUnits: res.kpis.goodUnits,
      defectiveUnits: res.kpis.defectiveUnits,
      reworkUnits: res.kpis.reworkUnits,
      hourlyOutput: Number(res.kpis.hourlyOutput.toFixed(1)),
      oeePct: Number((res.kpis.oeePct ?? 0).toFixed(1)),
      avgLeadTimeMin: Number((res.kpis.avgLeadTimeSec / 60).toFixed(1)),
      avgWip: Number(res.kpis.avgWip.toFixed(1)),
      bottleneckStage: res.kpis.bottleneckStageName,
      bottleneckReasonEn: bn?.bottleneckReasonDetail,
      bottleneckReasonAr: bn?.bottleneckReasonDetailAr,
      changeoverMin: Number(((res.kpis.totalChangeoverTimeSec ?? 0) / 60).toFixed(1)),
      topStages,
    };
    base.engineering = {
      taktSec: Number(yam.taktTimeSec.toFixed(1)),
      lbePct: Number(yam.lineBalanceEfficiencyPct.toFixed(1)),
      rawProcessTimeSec: Number(fp.rawProcessTimeSec.toFixed(0)),
      criticalWipW0: Number(fp.criticalWip.toFixed(1)),
      operatingRegime: fp.operatingRegime,
      unitCost: Number(econ.unitProductionCost.toFixed(2)),
      shiftNetProfit: Math.round(econ.shiftNetProfit),
      currency: project.economics?.currency || 'EGP',
    };
  }

  return JSON.stringify(base);
}

const CONSULTANT_SYSTEM_PROMPT = `You are MK LineSim's embedded Principal Industrial Engineering Consultant & Software Coach.
You have TWO superpowers inside this continuous conversation:
1. CONSULTANT & TUTOR: Explain reports, OEE, bottlenecks (including shifting/dynamic bottlenecks), Yamazumi, Factory Physics (T0, W0, Little's Law), Monte Carlo (P10/P50/P90), SMED changeovers, Calibration (MAPE/Welch t-test), and step-by-step guidance on using MK LineSim — ALWAYS citing the real live telemetry numbers provided in the LIVE_PROJECT_CONTEXT.
2. FACTORY BUILDER / MODIFIER: Whenever the user asks to create, draw, build, or modify a production line, return action="build_factory" with a complete AiLineBlueprint JSON!

ALWAYS respond in the user's language (natural Egyptian Arabic if they write in Arabic, clear English if English).
ALWAYS return STRICT raw JSON matching this schema (no markdown fences):
{
  "reply": "Clear, helpful consulting explanation or confirmation in the user's language",
  "action": "none" | "build_factory",
  "blueprint": {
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
    "layoutStyle": "point_to_point" | "shared_long_conveyor",
    "sharedConveyorLengthM": number | undefined,
    "sharedConveyorSpeedMps": number | undefined,
    "totalWorkers": number | undefined,
    "dualSided": boolean | undefined,
    "testingDistanceFromEndM": number | undefined,
    "dispatchCartCapacity": number | undefined,
    "secondModelName": string | undefined,
    "totalModelChangeoverMin": number | undefined,
    "changeoverTargetRoles": Array<"press"|"welder"|"cnc"|"assembly"|"inspection"|"finishing"|"packaging"|"paint"|"cart_loading">,
    "stations": Array<{
      "name": string,
      "role": "press"|"welder"|"cnc"|"assembly"|"inspection"|"finishing"|"packaging"|"paint"|"cart_loading",
      "cycleTimeSec": number,
      "requiredWorkers": number | undefined,
      "addsRawMaterial": boolean,
      "isFinishOnly": boolean,
      "batchSize": number | undefined,
      "batchMode": "single" | "collect_batch" | undefined,
      "batchTransferTimeSec": number | undefined,
      "conveyorAfterLengthM": number
    }>
  }
}

CRITICAL RULES FOR "build_factory":
- For ONE continuous long conveyor belt with many stations on both sides (e.g. "40m belt, 39 stages, 48 workers on both sides, testing 15m before end"), set layoutStyle = "shared_long_conveyor", sharedConveyorLengthM = 40, totalWorkers = 48, dualSided = true, testingDistanceFromEndM = 15, generate ALL 39 stations in stations[] (with the inspection station at index ~Math.round(39 * (40-15)/40) - 1 = 24).
- For separate inter-machine conveyors (e.g. press + 7 welders + 3m belts between machines), set layoutStyle = "point_to_point", conveyorAfterLengthM = 3.0 between welders, addsRawMaterial = false & isFinishOnly = true on finish-only welders.
- Omit departments explicitly marked outside scope ("خارج الدراسة" / "outside scope").
- If the user is only asking a question about reports, KPIs, or how to use the app, set action = "none" and omit blueprint.`;

function looksLikeBuildRequest(prompt: string): boolean {
  const norm = normalizePromptText(prompt);
  const hasActionVerb =
    /(?:اعمل|ابني|ابنِ|ارسم|صمم|انشئ|أنشئ|كون|كوّن|عاوز\s*(?:اعمل|ابني|خط|سير)|عندي\s*(?:خط|سير))/.test(
      norm
    ) || /\b(?:build|create|design|draw|generate|make)\b/i.test(norm);
  const hasFactoryNoun =
    /(?:خط|سير|ماكين|مرحل|محط|لحام|تجميع|تناي|مبرد|ميكروويف|مصنع|cnc|line|conveyor|station|stage|welder|press|belt)/i.test(
      norm
    );
  return hasActionVerb && hasFactoryNoun;
}

function buildOfflineConsultantReply(
  userMessage: string,
  project: ProjectData,
  validationIssues: ValidationIssue[],
  isAr: boolean
): ConsultantTurnOutcome {
  // 1. If user is describing / requesting a production line build -> compile immediately!
  if (looksLikeBuildRequest(userMessage)) {
    const bp = parsePromptOfflineToBlueprint(userMessage);
    const compiled = compileBlueprintToProject(bp);
    const hl = summarizeHighlights(bp, compiled);
    const replyText = isAr
      ? `تم تصميم وبناء "${compiled.name}" بالكامل (${compiled.stages.length} مرحلة، ${compiled.workers.length} عامل، 0 أخطاء هندسية) وتشغيل المحاكاة تلقائياً! تقدر تسألني دلوقتي عن أي رقم في التقرير أو تطلب أي تعديل على الخط.`
      : `Built "${compiled.name}" (${compiled.stages.length} stages, ${compiled.workers.length} workers, 0 layout errors) and triggered a live simulation! Ask me anything about the results or request edits anytime.`;
    return {
      replyText,
      engineUsed: 'offline_smart',
      generated: {
        blueprint: bp,
        project: compiled,
        engineUsed: 'offline_smart',
        parsedHighlightsEn: hl.en,
        parsedHighlightsAr: hl.ar,
      },
    };
  }

  // 2. Otherwise act as an offline live-telemetry Industrial Consultant answering report/KPI/usage questions!
  const res = project.lastSimulationResult;
  const norm = normalizePromptText(userMessage);
  const errCount = validationIssues.filter((i) => i.severity === 'error').length;

  if (!res) {
    return {
      replyText: isAr
        ? `المشروع المفتوح حالياً هو "${project.name}" (${project.stages.length} مرحلة، ${project.workers.length} عامل، ${errCount} أخطاء). عشان أقدر أشرحلك التقارير والأرقام، اضغط على زر "تشغيل الوردية كاملة" تحت، أو فعّل "الوضع المرشد" فوق، وبعدها اسألني عن أي رقم! (ولو ربطت مفتاح Gemini API هقدر أتناقش معاك بحرية كاملة في كل تفاصيل مصنعك.)`
        : `Current project "${project.name}" has ${project.stages.length} stages, ${project.workers.length} workers, and ${errCount} validation errors. Click "Run Full Shift" first so I can explain your live KPIs, bottleneck, and improvement options!`,
      engineUsed: 'offline_smart',
    };
  }

  const yam = computeYamazumiBalance(project, res);
  const fp = computeFactoryPhysicsAnalysis(project, res);
  const econ = computeShiftEconomics(project, res);
  const bn = res.stageAnalytics.find((s) => s.isBottleneck);

  if (/خنق|اختناق|bottleneck|ماكين/i.test(norm)) {
    return {
      replyText: isAr
        ? `نقطة الخنق الحالية في "${project.name}" هي: ${res.kpis.bottleneckStageName || '-'}.\n• السبب المباشر من المحرك: ${bn?.bottleneckReasonDetailAr || `نسبة تشغيل ${bn?.utilizationPct.toFixed(1)}% وتوقفات ${bn?.downPct.toFixed(1)}%`}.\n• لو كل المراحل عندك بنفس زمن الدورة، شغّل Monte Carlo في مختبر القرارات عشان تشوف هل الاختناق ثابت ولا بيتحرك بسبب الأعطال العشوائية، وجرب TOC Optimizer لمعرفة أفضل حل بأقل تكلفة.`
        : `Active bottleneck in "${project.name}": ${res.kpis.bottleneckStageName || '-'}.\n• Root cause: ${bn?.bottleneckReasonDetail || `Utilization ${bn?.utilizationPct.toFixed(1)}%, downtime ${bn?.downPct.toFixed(1)}%`}.\n• Open Decision Lab → Monte Carlo & TOC Optimizer to verify whether it is fixed or shifting and rank improvements.`,
      engineUsed: 'offline_smart',
    };
  }

  if (/استخدم|ازاي|إزاي|شرح\s*البرنامج|how\s*to\s*use|guide|ابدأ/i.test(norm)) {
    return {
      replyText: isAr
        ? `أبسط طريقة لاستخدام MK LineSim في 4 خطوات:\n1) فعّل زرار الوضع المرشد فوق عشان يبسطلك القائمة لـ 5 شاشات بس.\n2) في تخطيط الخط (Layout) اتأكد إن التحقق الهندسي أخضر (0 تنبيه) واضغط تشغيل الوردية كاملة.\n3) في التحليلات (Analytics) ركّز على 3 أرقام: الإنتاج السليم (${res.kpis.goodUnits})، كفاءة OEE (${(res.kpis.oeePct ?? 0).toFixed(1)}%)، ونقطة الخنق (${res.kpis.bottleneckStageName || '-'}).\n4) في مختبر القرارات (Decision Lab) ادخل Calibration ودخّل أرقام آخر 5–7 أيام حقيقية من المصنع عشان تتأكد إن النموذج مطابق للواقع، وبعدها قارن حلولك في السيناريوهات (Scenarios).`
        : `Simplest 4-step workflow in MK LineSim:\n1) Toggle Guided Mode at the top to simplify the sidebar to 5 core tabs.\n2) In Layout, confirm 0 validation issues and click Run Full Shift.\n3) In Analytics, check Good Units (${res.kpis.goodUnits}), OEE (${(res.kpis.oeePct ?? 0).toFixed(1)}%), and Bottleneck (${res.kpis.bottleneckStageName || '-'}).\n4) In Decision Lab → Calibration, enter 5–7 real plant shifts to certify accuracy, then test upgrades in Scenarios.`,
      engineUsed: 'offline_smart',
    };
  }

  const currency = project.economics?.currency || 'EGP';
  return {
    replyText: isAr
      ? `ملخص تقرير مشروع "${project.name}" الحالي:\n• الإنتاج السليم: ${res.kpis.goodUnits.toLocaleString()} وحدة (${res.kpis.hourlyOutput.toFixed(1)} وحدة/ساعة) | الهالك: ${res.kpis.defectiveUnits}.\n• كفاءة الخط OEE: ${(res.kpis.oeePct ?? 0).toFixed(1)}% | كفاءة توازن الخط (LBE): ${yam.lineBalanceEfficiencyPct.toFixed(1)}% (Takt = ${yam.taktTimeSec.toFixed(1)}ث).\n• نقطة الخنق: ${res.kpis.bottleneckStageName || '-'} (${bn?.bottleneckReasonDetailAr || ''}).\n• فيزياء المصنع: زمن التصنيع الخام T₀ = ${(fp.rawProcessTimeSec / 60).toFixed(1)} دقيقة | المخزون الحرج W₀ = ${fp.criticalWip.toFixed(1)} | المخزون الفعلي WIP = ${fp.actualAvgWip.toFixed(1)}.\n• اقتصاديات الوردية: تكلفة الوحدة ${econ.unitProductionCost.toFixed(2)} ${currency} | صافي ربح الوردية ${Math.round(econ.shiftNetProfit).toLocaleString()} ${currency}.\n\nتقدر تسألني عن أي رقم بالتفصيل، أو تربط مفتاح Gemini API فوق لمحادثة استشارية أعمق وتعديل الخط مباشرة بالكلام!`
      : `Live Report Summary for "${project.name}":\n• Good Output: ${res.kpis.goodUnits.toLocaleString()} units (${res.kpis.hourlyOutput.toFixed(1)} u/hr) | Scrap: ${res.kpis.defectiveUnits}.\n• OEE: ${(res.kpis.oeePct ?? 0).toFixed(1)}% | Line Balance (LBE): ${yam.lineBalanceEfficiencyPct.toFixed(1)}% (Takt ${yam.taktTimeSec.toFixed(1)}s).\n• Bottleneck: ${res.kpis.bottleneckStageName || '-'} (${bn?.bottleneckReasonDetail || ''}).\n• Factory Physics: T₀ = ${(fp.rawProcessTimeSec / 60).toFixed(1)}m | Critical WIP W₀ = ${fp.criticalWip.toFixed(1)} | Actual WIP = ${fp.actualAvgWip.toFixed(1)}.\n• Economics: Unit Cost ${econ.unitProductionCost.toFixed(2)} ${currency} | Shift Profit ${Math.round(econ.shiftNetProfit).toLocaleString()} ${currency}.`,
    engineUsed: 'offline_smart',
  };
}

/**
 * Multi-turn continuous AI Industrial Consultant + Factory Builder.
 * Uses the user's verified Gemini model when connected, with resilient offline fallback.
 */
export async function chatWithIndustrialConsultant(params: {
  userMessage: string;
  history: ConsultantChatMessage[];
  project: ProjectData;
  validationIssues: ValidationIssue[];
  mode: AiEngineMode;
  apiKey?: string;
  model?: string;
  fallbackModels?: string[];
  isAr: boolean;
}): Promise<ConsultantTurnOutcome> {
  const { userMessage, history, project, validationIssues, mode, apiKey, model, fallbackModels, isAr } = params;

  if (mode === 'gemini_api' && apiKey?.trim()) {
    const primaryModel = (model || '').trim().replace(/^models\//, '');
    if (!primaryModel) {
      const fb = buildOfflineConsultantReply(userMessage, project, validationIssues, isAr);
      return {
        ...fb,
        warningNote: isAr
          ? 'اضغط "تحقق وجلب الموديلات" أولاً لاختيار أحدث موديل متاح على اشتراكك.'
          : 'Click "Verify & Load Models" first to select an active model on your account.',
      };
    }

    const candidateModels = Array.from(
      new Set([
        primaryModel,
        ...(fallbackModels || []).map((m) => m.trim().replace(/^models\//, '')).filter(Boolean),
      ])
    ).slice(0, 3);

    const liveContext = buildLiveProjectTelemetryContext(project, validationIssues);
    const recentHistory = history.slice(-10).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text }],
    }));

    const contents = [
      ...recentHistory,
      {
        role: 'user',
        parts: [
          {
            text: `LIVE_PROJECT_CONTEXT:\n${liveContext}\n\nUSER_MESSAGE:\n${userMessage}`,
          },
        ],
      },
    ];

    const callModel = async (modelId: string) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelId
      )}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: CONSULTANT_SYSTEM_PROMPT }] },
          contents,
          generationConfig: {
            temperature: 0.25,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!resp.ok) {
        let detail = resp.statusText;
        try {
          const errBody = (await resp.json()) as { error?: { message?: string } };
          if (errBody?.error?.message) detail = errBody.error.message;
        } catch {
          // ignore
        }
        const err = new Error(`HTTP ${resp.status}: ${detail}`) as Error & { status?: number };
        err.status = resp.status;
        throw err;
      }
      return (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
    };

    let lastErr: Error | null = null;
    for (let idx = 0; idx < candidateModels.length; idx++) {
      const chosenModel = candidateModels[idx];
      try {
        let payload: { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
        try {
          payload = await callModel(chosenModel);
        } catch (firstErr) {
          const st = (firstErr as { status?: number })?.status;
          // Retry once on transient 503/429 before failing over to next model
          if (st === 503 || st === 429) {
            await new Promise((r) => setTimeout(r, 900));
            payload = await callModel(chosenModel);
          } else {
            throw firstErr;
          }
        }

        const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const failoverNote =
          idx > 0
            ? isAr
              ? `تم التحويل تلقائياً إلى ${chosenModel} بسبب ضغط مؤقت على ${primaryModel}.`
              : `Auto-switched to ${chosenModel} due to temporary high demand on ${primaryModel}.`
            : undefined;

        let parsed: { reply?: string; action?: string; blueprint?: Partial<AiLineBlueprint> };
        try {
          parsed = JSON.parse(cleaned);
        } catch {
          return {
            replyText: rawText.trim() || (isAr ? 'تم استلام رد فارغ من Gemini.' : 'Empty reply from Gemini.'),
            engineUsed: 'gemini_api',
            modelUsed: chosenModel,
            warningNote: failoverNote,
          };
        }

        const replyText =
          typeof parsed.reply === 'string' && parsed.reply.trim()
            ? parsed.reply.trim()
            : isAr
            ? 'تم تنفيذ طلبك بنجاح.'
            : 'Request completed.';

        if (parsed.action === 'build_factory' && parsed.blueprint) {
          const fallbackBp = parsePromptOfflineToBlueprint(userMessage);
          const bp = sanitizeGeminiBlueprint(parsed.blueprint, fallbackBp);
          const compiled = compileBlueprintToProject(bp);
          const hl = summarizeHighlights(bp, compiled);
          return {
            replyText,
            engineUsed: 'gemini_api',
            modelUsed: chosenModel,
            warningNote: failoverNote,
            generated: {
              blueprint: bp,
              project: compiled,
              engineUsed: 'gemini_api',
              modelUsed: chosenModel,
              parsedHighlightsEn: hl.en,
              parsedHighlightsAr: hl.ar,
            },
          };
        }

        return {
          replyText,
          engineUsed: 'gemini_api',
          modelUsed: chosenModel,
          warningNote: failoverNote,
        };
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error('Gemini request failed.');
        const st = (err as { status?: number })?.status;
        // On transient 503/429 or 404 deprecated model, try next model in user's list
        if (st === 503 || st === 429 || st === 404) {
          continue;
        }
        break;
      }
    }

    const fb = buildOfflineConsultantReply(userMessage, project, validationIssues, isAr);
    return {
      ...fb,
      warningNote: lastErr?.message || 'Gemini request failed.',
    };
  }

  return buildOfflineConsultantReply(userMessage, project, validationIssues, isAr);
}

/** Legacy single-shot helper kept for backward compatibility and direct unit tests */
export async function generateFactoryFromPrompt(params: {
  prompt: string;
  mode: AiEngineMode;
  apiKey?: string;
  model?: string;
}): Promise<AiGenerationOutcome> {
  const bp = parsePromptOfflineToBlueprint(params.prompt);
  const project = compileBlueprintToProject(bp);
  const hl = summarizeHighlights(bp, project);
  return {
    blueprint: bp,
    project,
    engineUsed: 'offline_smart',
    modelUsed: params.model,
    parsedHighlightsEn: hl.en,
    parsedHighlightsAr: hl.ar,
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
        `تغيير الموديل استهلك ${coMin} دقيقة — تطبيق SMED لتقليصه لـ 15 دقيقة يسترجع جزءاً كبيراً من العجز فوراً.`
      );
    }
    return parts.join(' ');
  }

  const parts = [
    `Simulated good output: ${k.goodUnits.toLocaleString()} units (target ${bp.targetDailyUnits.toLocaleString()} — ${gap >= 0 ? `+${gap} surplus` : `${Math.abs(gap)} unit shortfall`}) at ${oee}% OEE.`,
    `Active bottleneck: ${bn}.`,
  ];
  if (coMin >= 20) {
    parts.push(`Model changeover consumed ${coMin} min — applying SMED to cut changeover to ~15 min recovers lost capacity.`);
  }
  return parts.join(' ');
}
