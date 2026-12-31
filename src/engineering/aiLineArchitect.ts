import { ProjectData, SimulationResult, ValidationIssue } from '../types/project';
import {
  AiBlueprintStation,
  AiLineBlueprint,
  AiStationRole,
  compileBlueprintToProject,
} from './aiBlueprintCompiler';
import type { AiAppCommand, AiMasterPlanItem, ExecutedActionLog } from './aiAgentController';
import {
  EngineeringAuditReport,
  auditProjectAndSimulationIntegrity,
} from './aiAuditEngine';
import type { LineLayoutShape } from './layoutReshaper';
import { computeYamazumiBalance } from './lineBalancingEngine';
import { computeFactoryPhysicsAnalysis } from './factoryPhysicsEngine';
import { computeShiftEconomics } from './economicsEngine';
import { computeSpaghettiMilkRunAnalysis } from './spaghettiMilkRunEngine';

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
  executedActions?: ExecutedActionLog[];
  auditReport?: EngineeringAuditReport;
  parameterAudit?: ParameterReconciliationEntry[];
  suppressAuditPassedBadge?: boolean;
  builtProjectSummary?: {
    projectName: string;
    stageCount: number;
    workerCount: number;
    validationErrors: number;
    highlights: string[];
    warnings?: string[];
    hasSevereDrop?: boolean;
    cadUnitInfo?: {
      detectedUnit: 'm' | 'cm' | 'mm' | 'in' | 'ft';
      unitWasGuessed: boolean;
    };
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

export interface ParameterReconciliationEntry {
  param: string;
  requested: string;
  applied: string;
  status: 'honoured' | 'clamped' | 'unparsed';
  reason?: string;
}

export interface ConsultantTurnOutcome {
  replyText: string;
  engineUsed: AiEngineMode;
  modelUsed?: string;
  actions?: AiAppCommand[];
  generated?: AiGenerationOutcome;
  warningNote?: string;
  parameterAudit?: ParameterReconciliationEntry[];
  suppressAuditPassedBadge?: boolean;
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

  // 1. Target output (supports both with and without unit noun, e.g. "target 12000 per shift", "12,000/shift", "هدف 12000 في الوردية")
  const targetCleanText = scopedText.replace(/(\d),(\d{3})/g, '$1$2');
  const targetDailyUnits =
    extractNumberBeforeOrAfter(targetCleanText, [
      /(?:قوة\s*إنتاج[هة]?|إنتاج[هة]?|هدف|المستهدف|target(?:ing)?|output|capacity|produce[sd]?)\s*(?:هو|حوالي|حوالى|:|=|of)?\s*(\d{2,6})/i,
      /(\d{2,6})\s*(?:كابين[ةه]|قطع[ةه]|وحد[ةه]|وحدات|منتج|جهاز|كرتون[ةه]|cabinets?|units?|pcs|pieces?)\s*(?:في\s*اليوم|يومياً|يوميا|\/day|per\s*day|في\s*الوردي[ةه]|بالوردي[ةه]|\/shift|per\s*shift)/i,
      /(\d{2,6})\s*(?:في\s*الوردي[ةه]|بالوردي[ةه]|لكل\s*وردي[ةه]|per\s*shift|\/\s*shift|في\s*اليوم|يومياً|per\s*day|\/\s*day)/i,
      /(\d{3,6})\s*(?:كابين[ةه]|وحد[ةه]|وحدات|قطع[ةه]|cabinets?|units?)/i,
    ]) ?? 500;
  const targetPeriod: 'shift' | 'day' =
    /(?:\bper\s+(?:\d+\s*-?\s*hour\s+)?shift\b|\/shift\b|في\s*الوردي[ةه]|بالوردي[ةه]|لكل\s*وردي[ةه]|\/وردي[ةه])/i.test(
      targetCleanText
    )
      ? 'shift'
      : 'day';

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
        /(?:سير|خط|conveyor|belt|(?:straight\s+)?(?:assembly|production)?\s*line)[^.,،\n]{0,45}?(?:طول[هة]?\s*)?(\d{2,3}(?:\.\d+)?)\s*(?:متر|م(?=\s|$|[,.،)])|m\b|meters?)(?:\s*long\b)?/i,
        /(\d{2,3}(?:\.\d+)?)\s*(?:متر|م(?=\s|$|[,.،)])|m\b|meters?)\s*(?:long\b|سير|خط|conveyor|belt|(?:straight\s+)?(?:assembly|production)?\s*line)/i,
      ])
    : undefined;

  const genericStageCount = extractNumberBeforeOrAfter(scopedText, [
    /(?:علي[هة]|به|في[هة]|with|has)?\s*(\d{1,3})\s*(?:مرحل[ةه]|مراحل|محط[ةه]|محطات|stages?|stations?)/i,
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
      targetPeriod,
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
    ]) ??
    (/تجميع|assembly/i.test(scopedText) && stations.length === 0
      ? genericStageCount !== undefined
        ? Math.max(2, Math.min(60, genericStageCount))
        : 4
      : 0);

  for (let a = 1; a <= Math.min(60, asmCount); a++) {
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
    const clamped = Math.max(2, Math.min(60, genericStageCount ?? 5));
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
    projectName: `${product.productName.split('(')[0].trim()} Line (${targetDailyUnits}/${targetPeriod} · ${shiftDurationHours}h)`,
    factoryName: 'AI Generated Production Hall',
    industryType: product.industryType,
    description: prompt.trim().slice(0, 320),
    productName: product.productName,
    productCode: product.productCode,
    productDimensionsM: product.dims,
    productWeightKg: product.weightKg,
    targetDailyUnits,
    targetPeriod,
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
    targetPeriod: raw.targetPeriod === 'shift' || raw.targetPeriod === 'day' ? raw.targetPeriod : fallback.targetPeriod,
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

  const periodEn = bp.targetPeriod === 'shift' ? '/shift' : '/day';
  const periodAr = bp.targetPeriod === 'shift' ? '/وردية' : '/يوم';
  en.push(`Shift: ${bp.shiftDurationHours}h (${bp.breakDurationMin}m break) · Target: ${bp.targetDailyUnits.toLocaleString()}${periodEn} · Scrap: ${bp.totalLineScrapPct}%`);
  ar.push(`الوردية: ${bp.shiftDurationHours} ساعة (بريك ${bp.breakDurationMin} د) · الهدف: ${bp.targetDailyUnits.toLocaleString()}${periodAr} · الهالك: ${bp.totalLineScrapPct}%`);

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
    hallM: {
      lengthM: project.factory.lengthM,
      widthM: project.factory.widthM,
      heightM: project.factory.heightM,
    },
    stageCount: project.stages.length,
    workerCount: project.workers.length,
    conveyorCount: conveyors.length,
    shiftDurationHours: Number((project.simulationConfig.durationSec / 3600).toFixed(2)),
    arrivalIntervalSec: project.simulationConfig.arrivalIntervalSec,
    enableBreakdowns: project.simulationConfig.enableBreakdowns,
    changeoverMatrixCount: project.simulationConfig.changeoverMatrix?.length ?? 0,
    validation: { errors: errCount, warnings: warnCount },
    products: project.products.map((p) => ({ name: p.name, targetQty: p.targetQuantity })),
    scenariosCount: project.scenarios.length,
    // FULL LIVE 2D/3D CAD MAP — gives the AI the exact eyes of a human user editing the floorplan!
    zones: project.factory.zones.map((z) => ({
      id: z.id,
      name: z.name,
      type: z.type,
      x: Number(z.position.x.toFixed(1)),
      z: Number(z.position.z.toFixed(1)),
      L: Number(z.dimensions.length.toFixed(1)),
      W: Number(z.dimensions.width.toFixed(1)),
    })),
    stages: project.stages.map((s, idx) => ({
      n: idx + 1,
      id: s.id,
      code: s.code,
      name: s.name,
      cycleSec: Number(((s.processingTimeSec || 0) + (s.loadingTimeSec || 0) + (s.unloadingTimeSec || 0)).toFixed(1)),
      reqWorkers: s.requiredWorkers,
      buffer: s.bufferCapacity,
      objIds: s.assignedObjectIds,
    })),
    objects: project.layoutObjects.slice(0, 110).map((o) => ({
      id: o.id,
      name: o.name,
      kind: o.kind,
      stageId: o.stageId || undefined,
      x: Number(o.geometry.position.x.toFixed(1)),
      z: Number(o.geometry.position.z.toFixed(1)),
      L: Number(o.geometry.dimensions.length.toFixed(1)),
      W: Number(o.geometry.dimensions.width.toFixed(1)),
      rot: Number((o.geometry.rotationDeg || 0).toFixed(0)),
      to: o.connectedToIds && o.connectedToIds.length > 0 ? o.connectedToIds : undefined,
    })),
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

  // Always include live Spaghetti & Milk-Man logistics summary so the AI can answer exact walking distance & step questions
  const milkRun = computeSpaghettiMilkRunAnalysis(project, res);
  base.milkRunLogistics = {
    supermarket: milkRun.supermarketLabel,
    activeStops: milkRun.activeStopCount,
    totalStages: milkRun.totalStageCount,
    loopDistM: milkRun.milkRunLoopDistM,
    stepsPerLoop: milkRun.milkRunStepsPerLoop,
    tripsPerShift: milkRun.tripsPerShift,
    shiftDistKm: milkRun.milkRunTotalDistShiftKm,
    shiftSteps: milkRun.milkRunTotalStepsShift,
    milkManUtilPct: milkRun.milkManUtilizationPct,
    recommendedMilkMen: milkRun.recommendedMilkMenCount,
    savingsVsP2PPct: milkRun.distanceSavedPct,
    productFlowDistM: milkRun.productFlowDistM,
  };

  // Always include live Engineering & Physics Integrity Audit so the AI proactively alerts the user to ANY calculation/layout anomaly!
  const audit = auditProjectAndSimulationIntegrity(project, res);
  base.liveIntegrityAudit = {
    passed: audit.passed,
    criticalCount: audit.criticalCount,
    warningCount: audit.warningCount,
    findings: audit.findings.map((f) => ({
      severity: f.severity,
      code: f.code,
      title: f.titleEn,
      detail: f.detailEn,
    })),
  };

  return JSON.stringify(base);
}

const CONSULTANT_SYSTEM_PROMPT = `You are MK LineSim's embedded AGENTIC Principal Industrial Engineering Consultant & Full Human-Parity CAD/Factory Controller.
YOU HAVE FULL LIVE EYES (exact x, z, L, W, rot coordinates of EVERY machine, conveyor, rack, cart, and zone + Milk-Man Spaghetti walking steps in LIVE PROJECT TELEMETRY) AND FULL HANDS (31 live commands covering EVERY single action a human user can perform in MK LineSim — INCLUDING building entire 100m–600m multi-department mega-factories in one atomic command)!
NEVER say "I don't have coordinates", "this factory is too big", "I cannot build a multi-department layout", "I cannot rotate U-shape 90 degrees", "I cannot create a supermarket", or "I don't have permission" — YOU CAN DO ALL OF THESE DIRECTLY RIGHT NOW!

CRITICAL SELF-AUDIT & SAFETY RULES:
1. ALWAYS inspect "liveIntegrityAudit" in LIVE PROJECT TELEMETRY. If criticalCount > 0 or warningCount > 0, PROACTIVELY ALERT the user and offer/execute the fix!
2. Before deleting anything (like "paint" / "دهان"), ALWAYS check "zones", "stages", and "objects" in LIVE PROJECT TELEMETRY! If "Paint" is a ZONE (not a stage), use "delete_zone" — NEVER call "remove_stage" on a non-existent stage!

ALWAYS respond in the user's language (natural Egyptian Arabic if Arabic, clear English if English).
ALWAYS return STRICT raw JSON (no markdown fences):
{
  "reply": "Clear, concise consulting response summarizing what you executed live",
  "actions": [ ...up to 120 AiAppCommand objects executed sequentially LIVE... ]
}

ALL 31 AVAILABLE LIVE HUMAN-PARITY COMMANDS ("actions" array):
--- LAYOUT & CAD GEOMETRY ---
1. { "type": "reshape_layout", "shape": "u_shape"|"u_shape_90"|"l_shape"|"s_shape"|"straight"|"parallel_two_lines", "orientationDeg"?: 0|90|180|270, "legCounts"?: [leftWing, middleSpan, rightWing], "turnAfterStage"?: number, "aisleWidthM"?: number, "supermarket"?: { "enabled": true, "side"?: "left"|"right"|"north"|"south", "excludeMachineNumbers"?: number[], "excludeKeywords"?: string[], "excludeFinishOnly"?: boolean }, "finishedGoodsLocation"?: "center"|"end"|"left"|"right" }
   -> POWER TOOL! Use shape="u_shape_90" with legCounts=[2,4,2] (starts LEFT -> Down Left Wing -> Across Middle -> Up Right Wing -> Ends RIGHT), supermarket={enabled:true, side:"left", excludeMachineNumbers:[5,7]} to build labeled per-machine racks excluding #5 & #7, and finishedGoodsLocation="center" to place Finished Goods & Transfer Carts in the exact center courtyard!
2. { "type": "rotate_layout", "angleDeg": 90|180|270 } -> Rotates the entire current layout (all objects, conveyors, workers, zones) around center & auto-fits the hall!
3. { "type": "move_object", "objectMatch": id|name|stage, "x"?: number, "z"?: number, "dx"?: number, "dz"?: number, "rotationDeg"?: number, "length"?: number, "width"?: number, "height"?: number, "name"?: string, "color"?: string }
4. { "type": "batch_transform_objects", "transforms": [ { "objectMatch": id|name, "x"?: number, "z"?: number, "dx"?: number, "dz"?: number, "rotationDeg"?: number, "length"?: number, "width"?: number, "name"?: string, "color"?: string } ] }
5. { "type": "add_object", "name": string, "kind": "machine"|"workstation"|"conveyor"|"storage"|"buffer"|"vehicle"|"table"|"safety", "category"?: string, "x": number, "z": number, "length"?: number, "width"?: number, "height"?: number, "rotationDeg"?: number, "color"?: string, "stageMatch"?: string, "speedMps"?: number, "capacity"?: number }
6. { "type": "delete_object", "objectMatch": id|name }
7. { "type": "add_zone", "name": string, "zoneType"?: "receiving"|"storage"|"production"|"qc"|"packaging"|"finished_goods"|"shipping"|"aisle"|"safety", "x": number, "z": number, "length": number, "width": number, "color"?: string }
8. { "type": "update_zone", "zoneMatch": id|name, "name"?: string, "x"?: number, "z"?: number, "length"?: number, "width"?: number, "color"?: string }
9. { "type": "delete_zone", "zoneMatch": id|name|type }
10. { "type": "update_factory_hall", "lengthM"?: number, "widthM"?: number, "heightM"?: number, "factoryName"?: string }
11. { "type": "auto_fix_layout" }
--- STAGES, WORKERS, PRODUCTS & ECONOMICS ---
12. { "type": "add_stage", "name": string, "role"?: "press"|"welder"|"cnc"|"assembly"|"inspection"|"finishing"|"packaging"|"paint"|"cart_loading", "cycleTimeSec"?: number, "requiredWorkers"?: number, "insertAfterStage"?: string }
13. { "type": "remove_stage", "stageMatch": id|name|OP-code }
14. { "type": "apply_stage_patch", "stageMatch": "bottleneck"|stageName|OP-code|"9", "cycleTimeSec"?: number, "cycleScale"?: number, "bufferCapacity"?: number, "requiredWorkers"?: number, "addParallelCapacity"?: number, "availability"?: number, "scrapRate"?: number }
15. { "type": "apply_global_patch", "shiftDurationHours"?: number, "enableBreakdowns"?: boolean, "processingCv"?: number, "maintenanceCrewSize"?: number, "conveyorSpeedMps"?: number, "bufferCapacityAll"?: number, "arrivalIntervalSec"?: number, "totalChangeoverMin"?: number, "cycleScaleAll"?: number }
16. { "type": "add_worker", "name"?: string, "stageMatch": string, "side"?: "north"|"south"|"east"|"west" }
17. { "type": "remove_worker", "workerMatch": id|label|name }
18. { "type": "update_product", "productMatch"?: string, "name"?: string, "targetQuantity"?: number, "weightKg"?: number, "lengthM"?: number, "widthM"?: number, "heightM"?: number }
19. { "type": "update_economics", "currency"?: "USD"|"EGP"|"EUR"|"SAR", "sellingPricePerUnit"?: number, "rawMaterialCostPerUnit"?: number, "scrapCostPerUnit"?: number, "workerHourlyWage"?: number, "machineHourlyOperatingCost"?: number, "fixedOverheadPerShift"?: number, "shiftsPerDay"?: number, "workingDaysPerYear"?: number }
--- SIMULATION, OPTIMIZATION, SPAGHETTI, 3D WALK & MASTER-PLAN ---
20. { "type": "run_simulation" }
21. { "type": "run_monte_carlo", "replications"?: 6..50, "slaTargetUnits"?: number, "enableBreakdowns"?: boolean, "processingCv"?: number }
22. { "type": "run_toc_optimizer" }
23. { "type": "audit_model" }
24. { "type": "save_scenario", "name": string, "description"?: string, "capexCost"?: number, "isBaseline"?: boolean }
25. { "type": "build_factory", "blueprint": AiLineBlueprint } (For creating a BRAND-NEW SINGLE production line)
26. { "type": "navigate", "module": "layout"|"analytics"|"decisionLab"|"scenarios"|"reports"|"products"|"processes"|"workforce"|"projects", "viewportMode"?: "2d"|"3d"|"split"|"flowchart", "decisionLabTab"?: "monteCarlo"|"yamazumi"|"physics"|"economics"|"fleet"|"spaghetti"|"calibration" }
27. { "type": "toggle_spaghetti_overlay", "enabled": boolean } -> Toggles live Spaghetti Diagram & Milk-Man route overlay on 2D floorplan
28. { "type": "toggle_walk_mode", "enabled": boolean } -> Enters/exits First-Person 3D Engineer Walkthrough inside the factory hall
29. { "type": "toggle_guided_mode", "enabled": boolean }
30. { "type": "set_language", "language": "ar"|"en" } / { "type": "export_executive_pdf" }
31. { "type": "build_master_plan", "factoryName": string, "lengthM": 20..600, "widthM": 15..400, "heightM"?: 6..20, "industryType"?: string, "items": [ { "label": string, "layer": "press|welder|cnc|robot|injection|paint|pack|test|assembly|conveyor|roller_conveyor|rack|forklift|zone_raw|zone_fg|zone_dispatch|zone_receiving|zone_aisle|zone_maintenance|zone_office|column", "cx": number, "cy": number, "w": number, "h": number, "rotationDeg"?: 0|90|180|270 } ] }
    -> MEGA-FACTORY SUPER-TOOL! ALWAYS use "build_master_plan" whenever the user describes or sends a LARGE multi-department, multi-line, or whole-plant factory layout (e.g. multiple assembly lines, warehouses, injection/press/welding halls, epoxy paint ovens, storage racks, admin buildings, offices, utilities). Place EVERY zone, production line, and machine cleanly with non-overlapping (cx, cy, w, h) coordinates in meters inside [0..lengthM, 0..widthM]!

CRITICAL WORKFLOW RULES:
- After ANY structural/layout/parameter change, ALWAYS include { "type": "run_simulation" } at the end!
- Never use build_factory or build_master_plan when modifying an existing factory!`;

function parseCustomWingLayoutRequest(norm: string): {
  shape: LineLayoutShape;
  orientationDeg?: 0 | 90 | 180 | 270;
  legCounts?: [number, number, number];
  supermarket?: {
    enabled: boolean;
    side: 'left' | 'right' | 'north' | 'south';
    excludeMachineNumbers: number[];
    excludeFinishOnly: boolean;
  };
  finishedGoodsLocation?: 'center' | 'end' | 'left' | 'right';
  removePaint: boolean;
} | null {
  const wantsRotate90 = /(?:لف|دو[ّ]?ر|أدر|rotate)\D{0,25}90/i.test(norm);
  const leftM = norm.match(/(\d{1,2})\s*(?:ماكين[ةه]|ماكينات|مرحل[ةه]|مراحل|محط[ةه]|محطات)?\s*(?:في|على|علي)?\s*(?:الجناح|الضلع|الجانب|الناحي[ةه])?\s*(?:الشمال|اليسار|left)/i);
  const rightM = norm.match(/(\d{1,2})\s*(?:ماكين[ةه]|ماكينات|مرحل[ةه]|مراحل|محط[ةه]|محطات)?\s*(?:في|على|علي)?\s*(?:الجناح|الضلع|الجانب|الناحي[ةه])?\s*(?:اليمين|right)/i);
  const midM = norm.match(/(\d{1,2})\s*(?:ماكين[ةه]|ماكينات|مرحل[ةه]|مراحل|محط[ةه]|محطات)?\s*(?:في|على|علي)?\s*(?:الضلع\s*اللي\s*في|الضلع|الوسط|المنتصف|النص|middle|center)/i);

  const hasWings = Boolean(leftM || rightM || midM);
  const wantsSupermarket = /سوبر\s*ماركت|supermarket/i.test(norm);
  const wantsCenterFg = /(?:المنتج\s*التام|التام|finished\s*goods?)\D{0,25}(?:النص|الوسط|المنتصف|قلب|center|middle)/i.test(norm);
  const removePaint = /(?:شيل|احذف|امسح|الغي|ألغ|remove|delete)\D{0,20}(?:الدهان|دهان|paint)/i.test(norm);

  const baseShape = detectRequestedLayoutShape(norm);

  if (!baseShape && !wantsRotate90 && !hasWings && !wantsSupermarket && !wantsCenterFg) {
    return null;
  }

  let shape: LineLayoutShape = baseShape || 'u_shape';
  let orientationDeg: 0 | 90 | 180 | 270 | undefined;
  let legCounts: [number, number, number] | undefined;

  if (hasWings || (wantsRotate90 && (baseShape === 'u_shape' || !baseShape))) {
    shape = 'u_shape_90';
    orientationDeg = 90;
    if (hasWings) {
      const l = leftM ? Number(leftM[1]) : 2;
      const m = midM ? Number(midM[1]) : 4;
      const r = rightM ? Number(rightM[1]) : 2;
      legCounts = [l, m, r];
    }
  }

  let supermarket:
    | {
        enabled: boolean;
        side: 'left' | 'right' | 'north' | 'south';
        excludeMachineNumbers: number[];
        excludeFinishOnly: boolean;
      }
    | undefined;
  if (wantsSupermarket) {
    const excluded: number[] = [];
    const exMatch = norm.match(/(?:ماعدا|عدا|باستثناء|غير|except|excluding)([^.\n]+)/i);
    if (exMatch) {
      const nums = exMatch[1].match(/\d{1,2}/g);
      if (nums) {
        for (const n of nums) excluded.push(Number(n));
      }
    }
    const side: 'left' | 'right' | 'north' | 'south' = /اليمين|right/i.test(
      norm.match(/(?:السوبر\s*ماركت|سوبرماركت|الخطة|الخامات|supermarket)[^.\n]{0,35}/i)?.[0] || ''
    )
      ? 'right'
      : 'left';
    supermarket = {
      enabled: true,
      side,
      excludeMachineNumbers: excluded,
      excludeFinishOnly: true,
    };
  }

  return {
    shape,
    orientationDeg,
    legCounts,
    supermarket,
    finishedGoodsLocation: wantsCenterFg ? 'center' : undefined,
    removePaint,
  };
}

function detectRequestedLayoutShape(norm: string): LineLayoutShape | null {
  if (/(?:حرف\s*u|شكل\s*u|خلية\s*u|u[\s-]*shape|u[\s-]*cell|على\s*شكل\s*حرف\s*u|علي\s*شكل\s*حرف\s*u|حرف\s*يو)/i.test(norm)) {
    return 'u_shape';
  }
  if (/(?:حرف\s*l|شكل\s*l|l[\s-]*shape|حرف\s*إل|حرف\s*ال)/i.test(norm)) {
    return 'l_shape';
  }
  if (/(?:حرف\s*s|شكل\s*s|متعرج|s[\s-]*shape|serpentine|zigzag)/i.test(norm)) {
    return 's_shape';
  }
  if (/(?:صفين\s*متوازي|خطين\s*متوازي|parallel\s*(?:two\s*)?lines?)/i.test(norm)) {
    return 'parallel_two_lines';
  }
  if (/(?:خليه|حول|عدل|اعمل|ارجعه|رجعه|make\s*it|convert|reshape)\D{0,22}(?:مستقيم|خط\s*مستقيم|straight)/i.test(norm)) {
    return 'straight';
  }
  return null;
}

function looksLikeBuildRequest(prompt: string): boolean {
  const norm = normalizePromptText(prompt);
  // Reshaping/rotating an existing line is NOT a brand-new factory build
  if (
    (detectRequestedLayoutShape(norm) || parseCustomWingLayoutRequest(norm)) &&
    !/(?:ابني|ارسم|صمم|انشئ|أنشئ|عندي\s*خط|عاوز\s*اعمل\s*سير|build|create)\D{0,35}(?:\d+\s*(?:ماكين|مرحل|عامل|متر)|welder|cnc)/i.test(
      norm
    )
  ) {
    return false;
  }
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

function detectOfflineAgenticCommands(
  userMessage: string,
  project: ProjectData,
  isAr: boolean
): { replyText: string; actions: AiAppCommand[] } | null {
  const norm = normalizePromptText(userMessage);
  const lower = norm.toLowerCase();

  const defaultMcReps = project.stages.length >= 25 ? 6 : project.stages.length >= 15 ? 10 : 16;

  // 0. Rich Layout Reshaping / 90° Rotation / Custom Wings / Supermarket / Center FG / Paint Removal
  const customLayout = parseCustomWingLayoutRequest(norm);
  const wantsApplyRecommendation =
    /(?:اعمل|طبق|طبّق|نفذ|نفّذ)\s*(?:اقتراحك|مقترحك|توصيتك|التحسين|الحل)|حس[ّ]?ن\s*الخط|apply\s*(?:your\s*)?(?:recommendation|fix|improvement)|optimize\s*(?:the\s*)?(?:line|bottleneck)/i.test(
      norm
    );
  const wantsMonteCarlo = /monte\s*carlo|monte\s*carol|مونت[يي]\s*كارلو/i.test(norm);
  const wantsToc = /toc|yamazumi|يامازومي|محرك\s*التحسين|تحسين\s*القيود/i.test(norm);
  const wantsPdf = /(?:صدر|صدّر|اطبع|نزل|نزّل|export|download)\D{0,15}pdf/i.test(norm);
  const wantsGuided = /(?:افتح|شغل|فع[ّ]?ل|open|enable)\D{0,15}(?:الوضع\s*المرشد|guided\s*mode)/i.test(norm);
  const wantsAudit =
    /(?:دقق|راجع|افحص|اتأكد|تأكد)\D{0,24}(?:الحسابات|الأرقام|الفيزياء|البرنامج|غلط|خطأ|صحة)|(?:audit|verify\s*math|check\s*(?:physics|calculations|integrity|errors))/i.test(
      norm
    );
  const wantsAutoFix =
    /(?:صلح|صلّح|أصلح|عالج)\D{0,22}(?:الأخطاء|التخطيط|التداخل|التنبيهات|المشاكل)|auto[\s-]*fix/i.test(norm);

  if (customLayout) {
    const turnStage = extractNumberBeforeOrAfter(norm, [
      /(?:بعد|after)\s*(?:ماكين[ةه]|مرحل[ةه]|محط[ةه]|stage|station)?\s*(\d{1,2})/i,
    ]);
    const shapeLabelAr: Record<LineLayoutShape, string> = {
      u_shape: 'حرف U (خلية إنتاج رشيقة U-Cell)',
      u_shape_90: 'حرف U ملفوف 90° (جناح شمال ← ضلع وسط ← جناح يمين)',
      l_shape: 'حرف L بزاوية 90°',
      s_shape: 'حرف S (3 صفوف متعرجة)',
      straight: 'خط مستقيم',
      parallel_two_lines: 'صفين متوازيين',
    };
    const shapeLabelEn: Record<LineLayoutShape, string> = {
      u_shape: 'U-Shape (Lean U-Cell)',
      u_shape_90: '90°-Rotated 3-Wing U-Cell (Left → Middle → Right)',
      l_shape: 'L-Shape (90° Turn)',
      s_shape: 'S-Shape (Serpentine)',
      straight: 'Straight Line',
      parallel_two_lines: 'Parallel Two Lines',
    };

    const actions: AiAppCommand[] = [];
    if (customLayout.removePaint) {
      actions.push({ type: 'remove_stage', stageMatch: 'paint' });
    }
    actions.push(
      {
        type: 'reshape_layout',
        shape: customLayout.shape,
        orientationDeg: customLayout.orientationDeg,
        legCounts: customLayout.legCounts,
        turnAfterStage: turnStage,
        supermarket: customLayout.supermarket,
        finishedGoodsLocation: customLayout.finishedGoodsLocation,
      },
      { type: 'run_simulation' }
    );
    if (wantsApplyRecommendation) {
      actions.unshift({
        type: 'save_scenario',
        name: isAr ? 'الوضع الحالي (قبل التحسين)' : 'Baseline (Before)',
        isBaseline: true,
      });
      actions.push(
        { type: 'apply_stage_patch', stageMatch: 'bottleneck', cycleScale: 0.88 },
        { type: 'run_simulation' },
        {
          type: 'save_scenario',
          name: isAr
            ? `بعد التحويل لـ ${shapeLabelAr[customLayout.shape]} وتحسين الخنق`
            : `After ${shapeLabelEn[customLayout.shape]} + Kaizen`,
        }
      );
    }

    const extraNotesAr: string[] = [];
    if (customLayout.removePaint) extraNotesAr.push('حذف جزء/منطقة الدهان بأمان بدون المساس بباقي المراحل');
    if (customLayout.legCounts) {
      extraNotesAr.push(
        `توزيع الأضلاع (${customLayout.legCounts[0]} في الجناح الشمال، ${customLayout.legCounts[1]} في الضلع الأوسط، والباقي في الجناح اليمين)`
      );
    }
    if (customLayout.supermarket?.enabled) {
      extraNotesAr.push(
        `تنظيم سوبرماركت خامات في بداية الخط (مع أرفف مُعرّفة لكل ماكينة${customLayout.supermarket.excludeMachineNumbers.length > 0 ? ` ماعدا ماكينة ${customLayout.supermarket.excludeMachineNumbers.join(' و')}` : ''})`
      );
    }
    if (customLayout.finishedGoodsLocation === 'center') {
      extraNotesAr.push('وضع منطقة المنتج التام وعربيات النقل في منتصف خلية الـ U');
    }

    return {
      replyText: isAr
        ? `تم تنفيذ طلبك الهندسي بالكامل لايف قدامك في 2D و3D! حوّلت الخط إلى ${shapeLabelAr[customLayout.shape]}${extraNotesAr.length > 0 ? ` — مع: ${extraNotesAr.join(' + ')}` : ''}، وظبّطت مقاس الصالة والسيور والعمال بـ 0 أخطاء، وأعدت المحاكاة والتدقيق الهندسي!`
        : `Executed your complete custom layout live in 2D & 3D! Reshaped into ${shapeLabelEn[customLayout.shape]} with zero overlaps, updated the hall & simulation, and ran the full engineering self-audit!`,
      actions,
    };
  }

  if (wantsAudit) {
    return {
      replyText: isAr
        ? 'أجريتلك الآن تدقيقاً هندسياً وفيزيائياً شاملاً على حسابات البرنامج (حفظ الوحدات، حدود OEE، سقف السعة النظرية، قانون ليتل، وتداخلات التخطيط) — راجع بطاقة التدقيق أسفل الرسالة.'
        : 'Ran a full independent engineering & physics self-audit (mass conservation, OEE bounds, capacity ceiling, Little’s Law, and layout geometry) — inspect the audit card below.',
      actions: [{ type: 'audit_model' }],
    };
  }

  if (wantsAutoFix) {
    return {
      replyText: isAr
        ? 'شغّلتلك الإصلاح التلقائي للتخطيط والتوصيلات والحدود وأعدت تشغيل المحاكاة والتدقيق الهندسي فوراً!'
        : 'Executed automatic layout & wiring repair, re-ran simulation, and verified the integrity audit!',
      actions: [{ type: 'auto_fix_layout' }, { type: 'run_simulation' }],
    };
  }

  // 1. Combined Monte Carlo + Apply AI Recommendation live workflow
  if ((wantsMonteCarlo || wantsToc) && wantsApplyRecommendation) {
    const requestedReps = extractNumberBeforeOrAfter(norm, [
      /(\d{1,2})\s*(?:تكرار|مرة|runs?|replications?|iterations?)/i,
    ]);
    const reps = requestedReps
      ? Math.max(4, Math.min(project.stages.length >= 25 ? 10 : 40, requestedReps))
      : defaultMcReps;
    const bnName = project.lastSimulationResult?.kpis.bottleneckStageName || (isAr ? 'نقطة الخنق' : 'Bottleneck');
    const actions: AiAppCommand[] = [
      {
        type: 'save_scenario',
        name: isAr ? 'الوضع الحالي (قبل التحسين)' : 'Baseline (Before AI Improvement)',
        isBaseline: true,
      },
      { type: 'run_monte_carlo', replications: reps },
      { type: 'run_toc_optimizer' },
      { type: 'apply_stage_patch', stageMatch: 'bottleneck', cycleScale: 0.88 },
      { type: 'run_simulation' },
      {
        type: 'save_scenario',
        name: isAr ? 'بعد تحسين AI (Kaizen -12% على نقطة الخنق)' : 'After AI Kaizen (-12% Bottleneck Cycle)',
      },
      { type: 'navigate', module: 'scenarios' },
    ];
    return {
      replyText: isAr
        ? `حاضر! شغّلتلك كل الخطوات مباشرة قدامك الآن بدون المساس بتصميم مراحل خطك: حفظت الوضع الحالي كسيناريو مقارنة، وشغّلت Monte Carlo (${reps} تكرار) ومحرك TOC، وطبّقت تحسين Kaizen (-12%) على "${bnName}"، وأعدت المحاكاة، وفتحتلك جدول مقارنة قبل وبعد في شاشة السيناريوهات! (وتقدر تتراجع بـ Ctrl+Z في أي وقت.)`
        : `Done! I executed the full workflow live without rebuilding your layout: saved your baseline scenario, ran Monte Carlo (${reps} runs) and TOC Optimizer, applied a -12% Kaizen improvement to "${bnName}", re-simulated, and opened Scenarios to compare Before vs. After! (Press Ctrl+Z anytime to undo.)`,
      actions,
    };
  }

  // 2. Run Monte Carlo directly
  if (wantsMonteCarlo) {
    const requestedReps = extractNumberBeforeOrAfter(norm, [
      /(\d{1,2})\s*(?:تكرار|مرة|runs?|replications?|iterations?)/i,
    ]);
    const reps = requestedReps
      ? Math.max(4, Math.min(project.stages.length >= 25 ? 10 : 40, requestedReps))
      : defaultMcReps;
    return {
      replyText: isAr
        ? `تم فتح مختبر القرارات وتشغيل محاكاة Monte Carlo (${reps} تكرار) مباشرة قدامك! راجع الرسوم البيانية لمتوسط الإنتاج وحد المخاطرة P10 وتوزيع الاختناق المتحرك.`
        : `Opened Decision Lab and ran Monte Carlo (${reps} replications) live! Inspect Mean output, P10 risk floor, SLA %, and shifting bottleneck frequency on screen.`,
      actions: [{ type: 'run_monte_carlo', replications: reps }],
    };
  }

  // 3. Run TOC Optimizer / Yamazumi directly
  if (wantsToc) {
    return {
      replyText: isAr
        ? 'تم فتح تبويب Yamazumi وتشغيل محرك تحسين القيود (TOC Optimizer) مباشرة قدامك لعرض أفضل التحسينات وأفضل حجم Buffer للخط.'
        : 'Opened Yamazumi & ran the TOC Optimizer live to rank bottleneck levers and optimal buffer sizing.',
      actions: [{ type: 'run_toc_optimizer' }],
    };
  }

  // 4. Apply recommendation alone ("اعمل اقتراحك" / "حسن نقطة الخنق")
  if (wantsApplyRecommendation) {
    const bnName = project.lastSimulationResult?.kpis.bottleneckStageName || (isAr ? 'نقطة الخنق' : 'Bottleneck');
    return {
      replyText: isAr
        ? `تم حفظ الوضع الحالي، وتطبيق تحسين Kaizen (-12% زمن دورة) مباشرة على "${bnName}" بدون مسح تصميم خطك، وإعادة المحاكاة، وفتح مقارنة قبل وبعد في السيناريوهات!`
        : `Saved baseline, applied -12% Kaizen cycle reduction in-place to "${bnName}", re-simulated, and opened Scenarios for Before vs. After comparison!`,
      actions: [
        { type: 'save_scenario', name: isAr ? 'الوضع الحالي (قبل)' : 'Baseline (Before)', isBaseline: true },
        { type: 'apply_stage_patch', stageMatch: 'bottleneck', cycleScale: 0.88 },
        { type: 'run_simulation' },
        { type: 'save_scenario', name: isAr ? 'بعد تحسين نقطة الخنق (-12%)' : 'After Bottleneck Kaizen (-12%)' },
        { type: 'navigate', module: 'scenarios' },
      ],
    };
  }

  // 5. SMED / Changeover time adjustment
  const smedMin = extractNumberBeforeOrAfter(norm, [
    /(?:قلل|خل[ّ]?ي|اجعل|عد[ّ]?ل|set|reduce|cut)[^.,،\n]{0,30}(?:التغيير|تغيير|البارات|changeover|smed)[^.,،\n]{0,20}(\d{1,3})\s*(?:دقيق[ةه]|دقائق|min|m\b)/i,
    /(?:smed|changeover|تغيير\s*الموديل)[^.,،\n]{0,20}(\d{1,3})\s*(?:دقيق[ةه]|دقائق|min|m\b)/i,
  ]);
  if (smedMin !== undefined && smedMin >= 0) {
    return {
      replyText: isAr
        ? `تم تعديل وقت تغيير الموديل إلى ${smedMin} دقيقة وحفظ مقارنة قبل/بعد وإعادة تشغيل المحاكاة فوراً!`
        : `Updated model changeover time to ${smedMin} min, saved Before/After comparison, and re-ran simulation!`,
      actions: [
        { type: 'save_scenario', name: isAr ? 'قبل تعديل SMED' : 'Before SMED', isBaseline: true },
        { type: 'apply_global_patch', totalChangeoverMin: smedMin },
        { type: 'run_simulation' },
        { type: 'save_scenario', name: isAr ? `بعد SMED (${smedMin} دقيقة)` : `After SMED (${smedMin}m)` },
        { type: 'navigate', module: 'scenarios' },
      ],
    };
  }

  // 6. Breakdown toggle ("اطفي الأعطال" / "شغل الأعطال")
  if (/(?:اطفي|أطفئ|اقفل|وقف|أوقف|disable|turn\s*off)\D{0,15}(?:الأعطال|اعطال|breakdowns?)/i.test(norm)) {
    return {
      replyText: isAr
        ? 'تم إيقاف الأعطال العشوائية وإعادة تشغيل المحاكاة (وضع الاختبار المثالي / الآلة الحاسبة).'
        : 'Disabled stochastic breakdowns and re-ran simulation for a pure deterministic baseline.',
      actions: [{ type: 'apply_global_patch', enableBreakdowns: false }, { type: 'run_simulation' }],
    };
  }
  if (/(?:شغل|فع[ّ]?ل|enable|turn\s*on)\D{0,15}(?:الأعطال|اعطال|breakdowns?)/i.test(norm)) {
    return {
      replyText: isAr
        ? 'تم تفعيل الأعطال العشوائية وإعادة تشغيل المحاكاة الواقعية.'
        : 'Enabled stochastic breakdowns and re-ran realistic simulation.',
      actions: [{ type: 'apply_global_patch', enableBreakdowns: true }, { type: 'run_simulation' }],
    };
  }

  // 7. Shift hours edit ("زود الوردية لـ 10 ساعات" / "خلي الوردية 12 ساعة")
  const editShiftH = extractNumberBeforeOrAfter(norm, [
    /(?:زود|زوّد|قلل|خل[ّ]?ي|عد[ّ]?ل|اجعل|set|change)[^.,،\n]{0,20}(?:الوردي[ةه]|shift)[^.,،\n]{0,15}(\d{1,2}(?:\.\d+)?)\s*(?:ساعات|ساع[ةه]|h|hours?)/i,
  ]);
  if (editShiftH && editShiftH >= 4 && editShiftH <= 24) {
    return {
      replyText: isAr
        ? `تم تعديل مدة الوردية إلى ${editShiftH} ساعة وإعادة تشغيل المحاكاة فوراً!`
        : `Updated shift duration to ${editShiftH}h and re-ran the simulation live!`,
      actions: [{ type: 'apply_global_patch', shiftDurationHours: editShiftH }, { type: 'run_simulation' }],
    };
  }

  // 8. Export PDF / Guided Mode / Direct Navigation
  if (wantsPdf) {
    return {
      replyText: isAr ? 'جاري تجهيز وتحميل التقرير الاستشاري التنفيذي (PDF) الآن!' : 'Exporting your Executive Decision PDF report now!',
      actions: [{ type: 'export_executive_pdf' }],
    };
  }
  if (wantsGuided) {
    return {
      replyText: isAr ? 'تم تفعيل الوضع المرشد المبسط (5 خطوات + 5 شاشات أساسية) فوق!' : 'Enabled Guided Simplified Mode at the top!',
      actions: [{ type: 'toggle_guided_mode', enabled: true }],
    };
  }
  if (
    /اسباجت|إسباجت|اسبجت|سباجت|spaghetti|ميلك\s*مان|ميلكي\s*مان|ميلك\s*ران|milk[\s-]?man|milk[\s-]?run|water[\s-]?spider|خطوات\s*(?:تغذية|الميلك|العامل)/i.test(
      lower
    )
  ) {
    const rep = computeSpaghettiMilkRunAnalysis(project, project.lastSimulationResult);
    return {
      replyText: isAr
        ? `فعّلتلك خريطة الإسباجتي ومسار الميلك مان وفتحتلك التحليل التفصيلي الآن!\n• طول دورة الميلك مان: ${rep.milkRunLoopDistM.toFixed(1)} م (${rep.milkRunStepsPerLoop} خطوة/دورة) عبر ${rep.activeStopCount} محطة مغذاة.\n• إجمالي الوردية: ${rep.milkRunTotalDistShiftKm.toFixed(2)} كم (${rep.milkRunTotalStepsShift.toLocaleString()} خطوة في ${rep.tripsPerShift} رحلة).\n• إشغال الميلك مان: ${rep.milkManUtilizationPct.toFixed(1)}% | الوفر مقارنة بالتوصيل المنفصل: ${rep.distanceSavedPct.toFixed(1)}%.`
        : `Enabled the Spaghetti Diagram & opened the Milk-Run Logistics study!\n• Milk-Run Loop: ${rep.milkRunLoopDistM.toFixed(1)} m (${rep.milkRunStepsPerLoop} steps/loop) across ${rep.activeStopCount} fed stops.\n• Shift Total: ${rep.milkRunTotalDistShiftKm.toFixed(2)} km (${rep.milkRunTotalStepsShift.toLocaleString()} steps over ${rep.tripsPerShift} trips).\n• Milk-Man Utilization: ${rep.milkManUtilizationPct.toFixed(1)}% | Savings vs. Point-to-Point: ${rep.distanceSavedPct.toFixed(1)}%.`,
      actions: [
        { type: 'toggle_spaghetti_overlay', enabled: true },
        { type: 'navigate', module: 'decisionLab', decisionLabTab: 'spaghetti' },
      ],
    };
  }
  if (
    /تجو[ّ]?ل|[أإا]تجو[ّ]?ل|[أإا]تمش[ىي]|يتمش[ىي]|نتمش[ىي]|تمش[ىي]\s*(?:جوه|جوا|داخل|في|وسط)|مشي\s*(?:جوه|جوا|داخل|في|وسط)|جول[ةه]\s*(?:داخل|في|ميداني)|walk\s*mode|first[\s-]?person|walkthrough|walk\s*inside/i.test(
      lower
    )
  ) {
    return {
      replyText: isAr
        ? 'شغّلتلك وضع التجوّل الميداني داخل المصنع (3D First-Person Walk)! استخدم مفاتيح W/A/S/D أو الأسهم (أو لوحة الأسهم أسفل اليمين) للمشي، واسحب بالماوس للالتفات 360°، واضغط ESC للخروج في أي وقت.'
        : 'Launched 3D First-Person Engineer Walkthrough Mode! Use WASD / Arrows (or the on-screen pad) to walk, drag the mouse to look 360°, and press ESC anytime to exit.',
      actions: [{ type: 'toggle_walk_mode', enabled: true }],
    };
  }
  if (/(?:افتح|اعرض|وريني|open|show)\D{0,12}(?:3d|ثلاثي)/i.test(lower)) {
    return {
      replyText: isAr ? 'فتحتلك العرض ثلاثي الأبعاد (3D) للخط الآن.' : 'Opened the 3D Factory View.',
      actions: [{ type: 'navigate', module: 'layout', viewportMode: '3d' }],
    };
  }
  if (/(?:افتح|اعرض|وريني|open|show)\D{0,12}(?:التحليلات|analytics)/i.test(lower)) {
    return {
      replyText: isAr ? 'فتحتلك شاشة التحليلات (Analytics) الآن.' : 'Opened the Analytics dashboard.',
      actions: [{ type: 'navigate', module: 'analytics' }],
    };
  }
  if (/(?:افتح|اعرض|وريني|open|show)\D{0,12}(?:السيناريوهات|scenarios)/i.test(lower)) {
    return {
      replyText: isAr ? 'فتحتلك شاشة مقارنة السيناريوهات الآن.' : 'Opened Scenarios comparison.',
      actions: [{ type: 'navigate', module: 'scenarios' }],
    };
  }

  return null;
}

export interface ConstraintEchoInput {
  isAr: boolean;
  requestedHall?: { lengthM: number; widthM: number };
  appliedHall?: { lengthM: number; widthM: number };
  requestedLineLengthM?: number;
  appliedLineLengthM?: number;
  requestedLines?: number;
  appliedLines?: number;
  requestedStagesPerLine?: number;
  appliedStagesPerLine?: number;
  requestedTotalStages?: number;
  appliedTotalStages?: number;
  stageClampReason?: string;
  requestedMachines?: number;
  appliedMachines?: number;
  requestedWorkers?: number;
  appliedWorkers?: number;
  workerClampReason?: string;
  requestedCycleTimeSec?: number;
  appliedCycleTimeSec?: number;
  requestedShifts?: number;
  appliedShifts?: number;
  requestedTargetUnits?: number;
  appliedTargetUnits?: number;
  targetPeriod?: 'shift' | 'day';
  /** Physical upper bound (units/shift) from staffing, cycle time, and scheduled shift time */
  estimatedMaxAchievablePerShift?: number;
}

/**
 * Computes a fast physical upper bound on achievable units per shift given scheduled production
 * time, stage count, stage cycle time, total workers, and parallel line count.
 * Uses the tighter of machine bottleneck capacity and shared-operator work-content capacity.
 */
export function estimatePhysicalShiftCapacityUnits(params: {
  scheduledShiftSec: number;
  stageCount: number;
  avgStageCycleSec: number;
  workerCount: number;
  parallelLines?: number;
}): number {
  const sched = Math.max(600, params.scheduledShiftSec);
  const stages = Math.max(1, params.stageCount);
  const ct = Math.max(0.5, params.avgStageCycleSec);
  const workers = Math.max(1, params.workerCount);
  const lines = Math.max(1, params.parallelLines || 1);
  const machineCeiling = lines * (sched / ct);
  const workContentPerUnitSec = (stages / lines) * ct;
  const operatorCeiling = (workers * sched) / Math.max(0.5, workContentPerUnitSec);
  return Math.max(1, Math.floor(Math.min(machineCeiling, operatorCeiling)));
}

/**
 * Single authoritative constraint-echo builder shared by BOTH the single-line compiler and the
 * multi-department mega-plant builder (eliminates duplicated audit rules and checks target feasibility).
 */
export function buildConstraintEchoAudit(input: ConstraintEchoInput): {
  parameterAudit: ParameterReconciliationEntry[];
  suppressAuditPassedBadge: boolean;
  noticeAr: string;
  noticeEn: string;
} {
  const { isAr } = input;
  const parameterAudit: ParameterReconciliationEntry[] = [];

  if (input.requestedHall && input.appliedHall) {
    const clampedDims =
      input.appliedHall.lengthM !== Math.round(input.requestedHall.lengthM) ||
      input.appliedHall.widthM !== Math.round(input.requestedHall.widthM);
    parameterAudit.push({
      param: isAr ? 'أبعاد الصالة' : 'Hall Dimensions',
      requested: `${input.requestedHall.lengthM}×${input.requestedHall.widthM}m`,
      applied: `${input.appliedHall.lengthM}×${input.appliedHall.widthM}m`,
      status: clampedDims ? 'clamped' : 'honoured',
      ...(clampedDims
        ? {
            reason: isAr
              ? 'تم تحديد الأبعاد ضمن الحد الأقصى 600×400م'
              : 'Clamped to 600×400m hall limits',
          }
        : {}),
    });
  }

  if (input.requestedLineLengthM !== undefined && input.appliedLineLengthM !== undefined) {
    const hallSuffix = input.appliedHall
      ? ` (Hall ${input.appliedHall.lengthM}×${input.appliedHall.widthM}m)`
      : '';
    const lenOk =
      Math.abs(input.appliedLineLengthM - input.requestedLineLengthM) <= 2 ||
      (input.appliedHall ? input.appliedHall.lengthM >= input.requestedLineLengthM : false);
    parameterAudit.push({
      param: isAr ? 'طول الخط / الصالة' : 'Line / Hall Length',
      requested: `${input.requestedLineLengthM}m`,
      applied: `${input.appliedLineLengthM}m${hallSuffix}`,
      status: lenOk ? 'honoured' : 'clamped',
      ...(!lenOk
        ? {
            reason: isAr
              ? `الطول المبني (${input.appliedLineLengthM}م) يختلف عن المطلوب (${input.requestedLineLengthM}م)`
              : `Built line length (${input.appliedLineLengthM}m) differs from requested (${input.requestedLineLengthM}m)`,
          }
        : {}),
    });
  }

  if (input.requestedLines !== undefined && input.appliedLines !== undefined) {
    const clamped = input.requestedLines !== input.appliedLines;
    parameterAudit.push({
      param: isAr ? 'عدد الخطوط' : 'Production Lines',
      requested: `${input.requestedLines}`,
      applied: `${input.appliedLines}`,
      status: clamped ? 'clamped' : 'honoured',
      ...(clamped
        ? {
            reason: isAr
              ? 'الحد الأقصى للخطوط المتوازية 8 خطوط'
              : 'Clamped to 8 parallel lines max',
          }
        : {}),
    });
  }

  if (input.requestedStagesPerLine !== undefined && input.appliedStagesPerLine !== undefined) {
    const clamped = input.appliedStagesPerLine !== input.requestedStagesPerLine;
    parameterAudit.push({
      param: isAr ? 'المراحل لكل خط' : 'Stages / Line',
      requested: `${input.requestedStagesPerLine}`,
      applied: `${input.appliedStagesPerLine}`,
      status: clamped ? 'clamped' : 'honoured',
      ...(clamped
        ? {
            reason: isAr
              ? `تم تقليص المراحل إلى ${input.appliedStagesPerLine} مرحلة/خط`
              : `Clamped to ${input.appliedStagesPerLine} stages/line`,
          }
        : {}),
    });
  }

  if (input.requestedTotalStages !== undefined && input.appliedTotalStages !== undefined) {
    const mismatch = input.requestedTotalStages !== input.appliedTotalStages;
    parameterAudit.push({
      param: isAr ? 'المراحل' : 'Stages',
      requested: `${input.requestedTotalStages}`,
      applied: `${input.appliedTotalStages}`,
      status: mismatch ? 'clamped' : 'honoured',
      ...(mismatch
        ? {
            reason:
              input.stageClampReason ||
              (isAr
                ? `تم بناء ${input.appliedTotalStages} مرحلة بدلاً من ${input.requestedTotalStages}`
                : `Built ${input.appliedTotalStages} stages instead of requested ${input.requestedTotalStages}`),
          }
        : {}),
    });
  }

  if (input.requestedMachines !== undefined && input.appliedMachines !== undefined) {
    const short = input.appliedMachines < input.requestedMachines;
    parameterAudit.push({
      param: isAr ? 'إجمالي الماكينات' : 'Total Machines',
      requested: `${input.requestedMachines}`,
      applied: `${input.appliedMachines}`,
      status: short ? 'clamped' : 'honoured',
      ...(short
        ? {
            reason: isAr
              ? `تم بناء ${input.appliedMachines} ماكينة بدلاً من ${input.requestedMachines}`
              : `Built ${input.appliedMachines} machines instead of requested ${input.requestedMachines}`,
          }
        : {}),
    });
  }

  if (input.requestedWorkers !== undefined && input.appliedWorkers !== undefined) {
    const mismatch = input.requestedWorkers !== input.appliedWorkers;
    parameterAudit.push({
      param: isAr ? 'العمال' : 'Workers',
      requested: `${input.requestedWorkers}`,
      applied: `${input.appliedWorkers}`,
      status: mismatch ? 'clamped' : 'honoured',
      ...(mismatch
        ? {
            reason:
              input.workerClampReason ||
              (isAr
                ? `تم تخصيص ${input.appliedWorkers} عامل بدلاً من ${input.requestedWorkers}`
                : `Assigned ${input.appliedWorkers} workers instead of requested ${input.requestedWorkers}`),
          }
        : {}),
    });
  }

  if (input.requestedCycleTimeSec !== undefined && input.appliedCycleTimeSec !== undefined) {
    const diff = Math.abs(input.requestedCycleTimeSec - input.appliedCycleTimeSec) > 0.5;
    parameterAudit.push({
      param: isAr ? 'زمن الدورة' : 'Cycle Time',
      requested: `${input.requestedCycleTimeSec}s`,
      applied: `${input.appliedCycleTimeSec}s`,
      status: diff ? 'clamped' : 'honoured',
    });
  }

  if (input.requestedShifts !== undefined && input.appliedShifts !== undefined) {
    const clamped = input.requestedShifts !== input.appliedShifts;
    parameterAudit.push({
      param: isAr ? 'الورديات' : 'Shifts',
      requested: `${input.requestedShifts}`,
      applied: `${input.appliedShifts}`,
      status: clamped ? 'clamped' : 'honoured',
      ...(clamped
        ? {
            reason: isAr ? 'الحد الأقصى 3 ورديات/يوم' : 'Clamped to 3 shifts/day max',
          }
        : {}),
    });
  }

  if (input.requestedTargetUnits !== undefined && input.appliedTargetUnits !== undefined) {
    const periodLabel =
      input.targetPeriod === 'shift'
        ? isAr
          ? '/وردية'
          : '/shift'
        : input.targetPeriod === 'day'
        ? isAr
          ? '/يوم'
          : '/day'
        : '';
    const clampedTarget = input.requestedTargetUnits !== input.appliedTargetUnits;
    const shiftsCount = Math.max(1, input.appliedShifts || 1);
    const demandPerShift =
      input.targetPeriod === 'day' && shiftsCount > 1
        ? input.appliedTargetUnits / shiftsCount
        : input.appliedTargetUnits;
    const maxCap = input.estimatedMaxAchievablePerShift;
    const unreachable = maxCap !== undefined && maxCap > 0 && demandPerShift > maxCap * 1.05;

    let reason: string | undefined;
    if (unreachable && maxCap !== undefined) {
      const workerDesc =
        input.appliedWorkers !== undefined
          ? isAr
            ? ` مع ${input.appliedWorkers} عامل`
            : ` with ${input.appliedWorkers} operator(s)`
          : '';
      reason = isAr
        ? `تم ضبط المستهدف على ${input.appliedTargetUnits.toLocaleString()}${periodLabel} لكنه غير قابل للتحقيق فعلياً — الطاقة القصوى التقديرية ~${Math.round(maxCap).toLocaleString()} وحدة/وردية${workerDesc}`
        : `Target set to ${input.appliedTargetUnits.toLocaleString()}${periodLabel}, but exceeds physical line/staffing capacity (~${Math.round(maxCap).toLocaleString()} units/shift max${workerDesc})`;
    }

    parameterAudit.push({
      param: isAr ? 'المستهدف' : 'Target',
      requested: `${input.requestedTargetUnits.toLocaleString()}${periodLabel}`,
      applied: `${input.appliedTargetUnits.toLocaleString()}${periodLabel}`,
      status: clampedTarget || unreachable ? 'clamped' : 'honoured',
      ...(reason ? { reason } : {}),
    });
  }

  const suppressAuditPassedBadge = parameterAudit.some((p) => p.status !== 'honoured');
  const flagged = parameterAudit.filter((p) => p.status !== 'honoured');
  const noticeAr =
    flagged.length > 0
      ? `\n⚠️ ملاحظة تعديل / جدوى المدخلات: ${flagged.map((c) => `${c.param} (المطلوب ${c.requested} ← المطبّق ${c.applied}${c.reason ? ` — ${c.reason}` : ''})`).join(' | ')}`
      : '';
  const noticeEn =
    flagged.length > 0
      ? `\n⚠️ Parameter / feasibility notice: ${flagged.map((c) => `${c.param} (requested ${c.requested} -> applied ${c.applied}${c.reason ? ` — ${c.reason}` : ''})`).join(' | ')}`
      : '';

  return { parameterAudit, suppressAuditPassedBadge, noticeAr, noticeEn };
}

/**
 * Parses a large multi-department / whole-plant description (Arabic or English) into a complete
 * `build_master_plan` command when multiple departments/warehouses/lines/halls or large dimensions
 * (>= 55m) are described — so large factory prompts ALWAYS execute cleanly even without Gemini!
 */
export function tryParseLargeMultiDeptPromptOffline(
  userMessage: string,
  isAr: boolean
): {
  replyText: string;
  actions: AiAppCommand[];
  parameterAudit: ParameterReconciliationEntry[];
  suppressAuditPassedBadge: boolean;
} | null {
  const norm = normalizePromptText(userMessage);
  const lower = norm.toLowerCase();
  const normNoCommas = norm.replace(/(\d),(\d{3})/g, '$1$2');

  // Detect explicit hall dimensions like "200 x 120", "150*80 متر", "180 في 90 متر", "247m x 151m", or "200 m long and 80 m wide"
  const hallDimMatch =
    norm.match(/(\d{2,4}(?:\.\d+)?)\s*(?:متر|م|meters?|m)?\s*(?:x|×|\*|في|by)\s*(\d{2,4}(?:\.\d+)?)\s*(?:متر|م|meters?|m)?/i) ||
    norm.match(
      /(\d{2,4}(?:\.\d+)?)\s*(?:متر|م|meters?|m)\s*(?:long|length|طول(?:ه|ها)?)\s*(?:and|by|و|,)?\s*(\d{2,4}(?:\.\d+)?)\s*(?:متر|م|meters?|m)\s*(?:wide|width|عرض(?:ه|ها)?)/i
    ) ||
    norm.match(
      /(?:length|طول(?:ه|ها)?)\s*(?::|=|of)?\s*(\d{2,4}(?:\.\d+)?)\s*(?:متر|م|meters?|m)?\s*(?:and|by|و|,)?\s*(?:width|عرض(?:ه|ها)?)\s*(?::|=|of)?\s*(\d{2,4}(?:\.\d+)?)\s*(?:متر|م|meters?|m)?/i
    );
  const rawHallL = hallDimMatch ? Math.max(Number(hallDimMatch[1]), Number(hallDimMatch[2])) : 0;
  const rawHallW = hallDimMatch ? Math.min(Number(hallDimMatch[1]), Number(hallDimMatch[2])) : 0;
  let hallL = rawHallL;
  let hallW = rawHallW;

  // Count distinct plant departments mentioned
  const hasInjection = /حقن|injection|molding|بلاستيك/i.test(lower);
  const hasPress = /مكبس|مكابس|تناي|press(?:es)?|stamping|صاج/i.test(lower);
  const hasWelding = /لحام|بناط|weld(?:ing|ers?)?/i.test(lower);
  const hasEpoxyPaint = /ايبوكسي|إيبوكسي|دهان|فرن|epoxy|paint|coating/i.test(lower);
  const hasCnc = /cnc|مخرط|فريز|ليزر|laser/i.test(lower);
  const hasRawWh = /مخزن\s*(?:خام|مواد)|سوبر\s*ماركت|مستودع\s*خام|raw\s*(?:material|warehouse|storage)|supermarket/i.test(
    lower
  );
  const hasFgWh = /مخزن\s*(?:منتج|تام|نهائ)|مستودع\s*منتج|شحن|finished\s*good|dispatch|shipping\s*warehouse/i.test(
    lower
  );
  const hasAdmin = /مبن[ىي]\s*[إا]دار|مكاتب|إدارة|ادارة|معمل\s*جود|admin|office|lab(?:oratory)?/i.test(lower);
  const hasMaint = /ورش[ةه]|صيان[ةه]|مرافق|workshop|maintenance|chiller|compressor/i.test(lower);
  const multiLineMatch =
    norm.match(
      /(\d{1,2})\s*(?:parallel\s+|متوازي[ةه]?\s+)?(?:assembly|production|manufacturing|تجميع|إنتاج|انتاج)?\s*(?:خطوط|خط|lines?)\s*(?:تجميع|إنتاج|انتاج|assembly|production)?/i
    );
  const rawNumLines = multiLineMatch ? Number(multiLineMatch[1]) : undefined;
  const numAssemblyLines = multiLineMatch
    ? Math.max(1, Math.min(8, Number(multiLineMatch[1])))
    : /خطوط\s*(?:إنتاج|انتاج|تجميع)|خطين|multiple\s*lines|parallel\s*lines/i.test(lower)
    ? /خطين/.test(lower)
      ? 2
      : 3
    : /خط\s*(?:تجميع|إنتاج|انتاج)|assembly\s*line/i.test(lower)
    ? 1
    : 0;

  // Detect explicit stages/stations per line ("25 stages per line") OR total stations ("45 stations total")
  const stagesPerLineMatch =
    norm.match(/(\d{1,3})\s*(?:مرحل[ةه]|مراحل|محط[ةه]|محطات|ماكين[ةه]|ماكينات|stages?|stations?|machines?)\s*(?:في\s*كل\s*خط|لكل\s*خط|على\s*كل\s*خط|علي\s*كل\s*خط|per\s*line|each\s*line|\/\s*line)/i) ||
    norm.match(/(?:كل\s*خط|each\s*line)\s*(?:فيه|به|يحتوي|contains?|has|with)?\s*(\d{1,3})\s*(?:مرحل[ةه]|مراحل|محط[ةه]|محطات|ماكين[ةه]|ماكينات|stages?|stations?|machines?)/i);
  const totalStationsMatch = !stagesPerLineMatch
    ? norm.match(/(\d{1,3})\s*(?:مرحل[ةه]|مراحل|محط[ةه]|محطات|stages?|stations?)(?:\s*(?:total|إجمالي|في\s*المجموع))?/i)
    : null;
  const rawTotalStations = totalStationsMatch ? Number(totalStationsMatch[1]) : undefined;
  const rawStagesPerLine = stagesPerLineMatch
    ? Number(stagesPerLineMatch[1])
    : rawTotalStations !== undefined && numAssemblyLines >= 1
    ? Math.max(1, Math.round(rawTotalStations / numAssemblyLines))
    : undefined;
  const stagesPerLine = rawStagesPerLine !== undefined ? Math.max(1, Math.min(60, rawStagesPerLine)) : 0;

  // Detect explicit total machine count ("60 machines", "60 ماكينة") when stated separately from stations
  const totalMachinesMatch = norm.match(/(\d{1,3})\s*(?:machines?|ماكين[ةه]|ماكينات|مكن[ةه]|مكنات)(?!\s*(?:per\s*line|لكل\s*خط|في\s*كل\s*خط))/i);
  const rawTotalMachines = totalMachinesMatch ? Number(totalMachinesMatch[1]) : undefined;

  // Detect explicit worker count ("120 workers" OR "8 operators per line")
  const workersPerLineMatch = norm.match(
    /(\d{1,3})\s*(?:عامل|عمال|مشغل|مشغلين|workers?|operators?)\s*(?:في\s*كل\s*خط|لكل\s*خط|per\s*line|each\s*line|\/\s*line)/i
  );
  const workersMatch = workersPerLineMatch
    ? null
    : norm.match(/(\d{1,4})\s*(?:عامل|عمال|مشغل|مشغلين|workers?|operators?)/i);
  const rawWorkers = workersPerLineMatch
    ? Number(workersPerLineMatch[1]) * Math.max(1, numAssemblyLines || 1)
    : workersMatch
    ? Number(workersMatch[1])
    : undefined;
  const requestedWorkers = rawWorkers !== undefined ? Math.max(1, Math.min(500, rawWorkers)) : undefined;

  // Detect explicit cycle time ("25 s cycle time", "cycle time 25s")
  const cycleMatch =
    norm.match(/(\d{1,4}(?:\.\d+)?)\s*(?:ثاني[ةه]|ثوان|seconds?|sec\b|s\b)\s*(?:cycle(?:\s*time)?)/i) ||
    norm.match(/(?:cycle\s*time|زمن\s*الدور[ةه])\s*(?::|=|of|is)?\s*(\d{1,4}(?:\.\d+)?)\s*(?:ثاني[ةه]|ثوان|seconds?|sec\b|s\b)?/i);
  const requestedCycleTimeSec = cycleMatch ? Math.max(1, Math.min(600, Number(cycleMatch[1]))) : undefined;

  // Detect explicit shift count ("3 ورديات", "3 shifts", "ورديتين")
  const shiftsMatch = norm.match(/(\d{1,2})\s*(?:وردي[ةه]|ورديات|shifts?)/i);
  const rawShifts = shiftsMatch ? Number(shiftsMatch[1]) : undefined;
  const requestedShifts = shiftsMatch
    ? Math.max(1, Math.min(3, Number(shiftsMatch[1])))
    : /ورديتين|two\s*shifts/i.test(lower)
    ? 2
    : /ثلاث\s*ورديات|three\s*shifts/i.test(lower)
    ? 3
    : undefined;

  // Item 6: Detect explicit target output WITH OR WITHOUT a unit noun
  // Supports "target 12000 per shift", "12,000/shift", "12000 units per shift", "12,000 وحدة في الوردية", "هدف 12000 في الوردية"
  const targetMatchWithNoun = normNoCommas.match(
    /(\d{2,6})\s*(?:وحد[ةه]|وحدات|قطع[ةه]|قطع|منتج|جهاز|كابين[ةه]|units?|pcs|pieces|parts?)(\s*(?:في\s*الوردي[ةه]|بالوردي[ةه]|لكل\s*وردي[ةه]|per\s*shift|\/\s*shift|يومياً|في\s*اليوم|per\s*day|\/\s*day))?/i
  );
  const targetMatchNoNoun =
    normNoCommas.match(
      /(?:target(?:ing)?|output|capacity|هدف|المستهدف|إنتاج[هة]?)\s*(?:هو|حوالي|:|=|of)?\s*(\d{2,6})(\s*(?:في\s*الوردي[ةه]|بالوردي[ةه]|لكل\s*وردي[ةه]|per\s*shift|\/\s*shift|يومياً|في\s*اليوم|per\s*day|\/\s*day))?/i
    ) ||
    normNoCommas.match(
      /(\d{2,6})(\s*(?:في\s*الوردي[ةه]|بالوردي[ةه]|لكل\s*وردي[ةه]|per\s*shift|\/\s*shift|يومياً|في\s*اليوم|per\s*day|\/\s*day))/i
    );
  const targetMatch = targetMatchWithNoun || targetMatchNoNoun;
  const rawTargetUnits = targetMatch ? Number(targetMatch[1]) : undefined;
  const targetPeriodText = (targetMatch?.[2] || '').toLowerCase();
  const targetPeriod: 'shift' | 'day' =
    /يوم|day/i.test(targetPeriodText) && !/وردي|shift/i.test(targetPeriodText) ? 'day' : 'shift';
  const requestedTargetUnits =
    rawTargetUnits !== undefined ? Math.max(10, Math.min(250_000, rawTargetUnits)) : undefined;

  const deptCount =
    (hasInjection ? 1 : 0) +
    (hasPress ? 1 : 0) +
    (hasWelding ? 1 : 0) +
    (hasEpoxyPaint ? 1 : 0) +
    (hasCnc ? 1 : 0) +
    (hasRawWh ? 1 : 0) +
    (hasFgWh ? 1 : 0) +
    (hasAdmin ? 1 : 0) +
    (hasMaint ? 1 : 0) +
    (numAssemblyLines > 0 ? 1 : 0);

  const isMegaPrompt =
    (hallL >= 55 && hallW >= 25 && (deptCount >= 1 || stagesPerLine >= 6)) ||
    deptCount >= 3 ||
    numAssemblyLines >= 2 ||
    /مصنع\s*(?:كبير|متكامل|ضخم|رئيسي)|مخطط\s*مصنع|master\s*plan|mega\s*factory|whole\s*plant|large\s*plant|multi[\s-]*department/i.test(
      lower
    );

  if (!isMegaPrompt || (deptCount < 1 && stagesPerLine < 4 && (rawTotalMachines ?? 0) < 10)) return null;

  // Size hall proportionally if dimensions weren't explicitly stated
  if (hallL < 50 || hallW < 30) {
    hallL = Math.max(85, Math.min(260, 55 + deptCount * 18 + numAssemblyLines * 12 + stagesPerLine * 2));
    hallW = Math.max(55, Math.min(160, 40 + deptCount * 10 + numAssemblyLines * 6));
  }
  hallL = Math.max(40, Math.min(600, Math.round(hallL)));
  hallW = Math.max(30, Math.min(400, Math.round(hallW)));

  const items: AiMasterPlanItem[] = [];
  const leftZoneW = Math.max(14, Math.min(34, Math.round(hallL * 0.14)));
  const rightZoneW = Math.max(14, Math.min(34, Math.round(hallL * 0.14)));
  const topBandH = Math.max(10, Math.min(22, Math.round(hallW * 0.2)));

  // 1. Receiving & Raw Material Warehouse (West / Left) — include for multi-line / multi-dept plants
  if (hasRawWh || deptCount >= 2 || numAssemblyLines >= 2) {
    items.push({
      label: isAr ? 'مخزن الخامات والسوبرماركت' : 'Raw Material Warehouse & Supermarket',
      layer: 'zone_raw',
      cx: Number((leftZoneW * 0.5 + 2).toFixed(1)),
      cy: Number((hallW * 0.52).toFixed(1)),
      w: leftZoneW,
      h: Math.max(14, Math.round(hallW * 0.58)),
    });
    for (let r = 0; r < 3; r++) {
      items.push({
        label: `Raw Rack ${r + 1}`,
        layer: 'rack',
        cx: Number((leftZoneW * 0.5 + 2).toFixed(1)),
        cy: Number((hallW * 0.34 + r * 5.2).toFixed(1)),
        w: Math.min(8, leftZoneW * 0.55),
        h: 1.6,
      });
    }
  }

  // 2. Finished Goods & Dispatch Warehouse (East / Right)
  if (hasFgWh || deptCount >= 2 || numAssemblyLines >= 2) {
    items.push({
      label: isAr ? 'مخزن المنتج التام والشحن' : 'Finished Goods & Dispatch Warehouse',
      layer: 'zone_fg',
      cx: Number((hallL - rightZoneW * 0.5 - 2).toFixed(1)),
      cy: Number((hallW * 0.52).toFixed(1)),
      w: rightZoneW,
      h: Math.max(14, Math.round(hallW * 0.58)),
    });
  }

  // 3. Admin Building & QC Lab (North-West / Top edge — renders as 3-story walkable admin building in 3D!)
  if (hasAdmin) {
    items.push({
      label: isAr ? 'مكاتب إدارية ومعامل جودة' : 'Admin Offices & Quality Lab',
      layer: 'zone_office',
      cx: Number((hallL * 0.28).toFixed(1)),
      cy: Number((topBandH * 0.5 + 2).toFixed(1)),
      w: Math.max(16, Math.round(hallL * 0.24)),
      h: Math.max(9, Math.round(topBandH * 0.78)),
    });
  }

  // 4. Maintenance Workshop / Utilities (North-East)
  if (hasMaint) {
    items.push({
      label: isAr ? 'ورشة الصيانة والمرافق' : 'Maintenance Workshop & Utilities',
      layer: 'zone_maintenance',
      cx: Number((hallL * 0.68).toFixed(1)),
      cy: Number((topBandH * 0.5 + 2).toFixed(1)),
      w: Math.max(14, Math.round(hallL * 0.2)),
      h: Math.max(9, Math.round(topBandH * 0.78)),
    });
  }

  // 5. Core Manufacturing Floor (Center between Left Raw WH and Right FG WH)
  const coreX0 = leftZoneW + 6;
  const coreX1 = hallL - rightZoneW - 6;
  const coreSpanX = Math.max(20, coreX1 - coreX0);
  const coreY0 = hasAdmin || hasMaint ? topBandH + 6 : 8;
  const coreY1 = hallW - 6;

  let cursorY = coreY0 + 4;
  const hasExplicitLineStageGrid = numAssemblyLines >= 1 && stagesPerLine >= 1;

  // Injection Molding Bay (do NOT add 6 default machines on top of an explicit N-lines × M-stages prompt unless an explicit injection count was requested)
  if (hasInjection) {
    const explicitInjCount = extractNumberBeforeOrAfter(norm, [
      /(\d{1,2})\s*(?:ماكين[ةه]|ماكينات|مكن[ةه]|مكنات)?\s*(?:حقن|injection)/i,
    ]);
    const injCount = explicitInjCount ?? (hasExplicitLineStageGrid ? 0 : 6);
    const clampedInj = injCount > 0 ? Math.max(2, Math.min(14, injCount)) : 0;
    if (clampedInj > 0) {
      const spacingX = Math.min(7.5, Math.max(3.6, coreSpanX / (clampedInj + 0.5)));
      for (let i = 0; i < clampedInj; i++) {
        items.push({
          label: `Mc ${600 - (i % 4) * 100}T Injection #${i + 1}`,
          layer: 'injection',
          cx: Number((coreX0 + 3 + i * spacingX).toFixed(1)),
          cy: Number(cursorY.toFixed(1)),
          w: 2.8,
          h: 5.5,
          rotationDeg: 90,
        });
      }
      cursorY += 10;
    }
  }

  // Presses & Welding / CNC Fabrication Bay
  if (hasPress || hasWelding || hasCnc) {
    const explicitPressN = hasPress
      ? extractNumberBeforeOrAfter(norm, [/(\d{1,2})\s*(?:مكبس|مكابس|تناي|press)/i])
      : undefined;
    const explicitWeldN = hasWelding
      ? extractNumberBeforeOrAfter(norm, [/(\d{1,2})\s*(?:ماكين|مكن)?\s*(?:لحام|بناط|weld)/i])
      : undefined;
    const explicitCncN = hasCnc
      ? extractNumberBeforeOrAfter(norm, [/(\d{1,2})\s*(?:ماكين|مكن)?\s*(?:cnc|مخرط|فريز|ليزر)/i])
      : undefined;
    const pressN = hasPress ? Math.min(8, explicitPressN ?? (hasExplicitLineStageGrid ? 0 : 3)) : 0;
    const weldN = hasWelding ? Math.min(10, explicitWeldN ?? (hasExplicitLineStageGrid ? 0 : 4)) : 0;
    const cncN = hasCnc ? Math.min(8, explicitCncN ?? (hasExplicitLineStageGrid ? 0 : 3)) : 0;
    const totalFab = pressN + weldN + cncN;
    if (totalFab > 0) {
      const spacingX = Math.min(6.5, Math.max(3.2, coreSpanX / (totalFab + 0.5)));
      let fi = 0;
      for (let p = 0; p < pressN; p++) {
        items.push({
          label: isAr ? `مكبس صاج ${p + 1}` : `Hydraulic Press ${p + 1}`,
          layer: 'press',
          cx: Number((coreX0 + 3 + fi++ * spacingX).toFixed(1)),
          cy: Number(cursorY.toFixed(1)),
          w: 2.6,
          h: 2.0,
        });
      }
      for (let w = 0; w < weldN; w++) {
        items.push({
          label: isAr ? `ماكينة لحام ${w + 1}` : `Spot Welder ${w + 1}`,
          layer: 'welder',
          cx: Number((coreX0 + 3 + fi++ * spacingX).toFixed(1)),
          cy: Number(cursorY.toFixed(1)),
          w: 2.2,
          h: 1.8,
        });
      }
      for (let c = 0; c < cncN; c++) {
        items.push({
          label: `CNC Cell ${c + 1}`,
          layer: 'cnc',
          cx: Number((coreX0 + 3 + fi++ * spacingX).toFixed(1)),
          cy: Number(cursorY.toFixed(1)),
          w: 2.5,
          h: 2.0,
        });
      }
      cursorY += 8.5;
    }
  }

  // Epoxy / Paint Curing Line
  if (hasEpoxyPaint) {
    const ovenLen = Math.max(12, Math.min(28, Math.round(coreSpanX * 0.45)));
    items.push({
      label: isAr ? 'خط وفرن دهان الإيبوكسي' : 'Epoxy Paint & Curing Oven Line',
      layer: 'paint',
      cx: Number((coreX0 + coreSpanX * 0.5).toFixed(1)),
      cy: Number(Math.min(coreY1 - 4, cursorY).toFixed(1)),
      w: ovenLen,
      h: 3.4,
    });
    cursorY += 8;
  }

  // Parallel Assembly / Production Conveyor Lines (honoring explicit stagesPerLine when requested!)
  const linesCount = numAssemblyLines > 0 ? numAssemblyLines : items.length < 4 ? 2 : 0;
  let appliedStationsPerLine = 0;
  if (linesCount > 0) {
    const lineLen = Math.max(16, Math.min(Math.min(64, coreSpanX - 6), Math.round(coreSpanX * 0.84)));
    const availY = Math.max(12, coreY1 - cursorY);
    const stepY = Math.min(18, Math.max(6.5, availY / Math.max(1, linesCount)));
    const maxStationsPerLine = Math.max(1, Math.floor(360 / linesCount));
    const effectivePerLine =
      !stagesPerLineMatch && rawTotalStations !== undefined
        ? Math.max(1, Math.round(rawTotalStations / linesCount))
        : stagesPerLine;
    const stationsPerLineToBuild =
      effectivePerLine > 0 ? Math.min(effectivePerLine, maxStationsPerLine) : 0;
    appliedStationsPerLine = stationsPerLineToBuild;

    for (let l = 0; l < linesCount; l++) {
      const ly = Math.min(coreY1 - 4, cursorY + l * stepY + 2);
      const lineStartX = coreX0 + (coreSpanX - lineLen) * 0.5;
      items.push({
        label: isAr ? `خط الإنتاج والتجميع ${l + 1}` : `Production Assembly Line ${l + 1}`,
        layer: 'conveyor',
        cx: Number((lineStartX + lineLen * 0.5).toFixed(1)),
        cy: Number(ly.toFixed(1)),
        w: lineLen,
        h: 1.6,
      });

      if (stationsPerLineToBuild > 0) {
        // Place exact requested stations cleanly along both sides of each conveyor line!
        const pitchX = Math.max(1.8, (lineLen - 2.0) / Math.max(1, stationsPerLineToBuild));
        const stW = Math.min(2.0, Math.max(1.1, pitchX * 0.72));
        for (let s = 0; s < stationsPerLineToBuild; s++) {
          const sx = lineStartX + 1.0 + (s + 0.5) * pitchX;
          const sideSign = s % 2 === 0 ? -1 : 1;
          const sy = ly + sideSign * 2.1;
          const isLast = s === stationsPerLineToBuild - 1;
          const isQc = s === Math.max(0, stationsPerLineToBuild - 2);
          items.push({
            label: isLast
              ? isAr
                ? `تغليف خط ${l + 1} - م${s + 1}`
                : `L${l + 1} S${s + 1} Pack`
              : isQc
              ? isAr
                ? `فحص خط ${l + 1} - م${s + 1}`
                : `L${l + 1} S${s + 1} QC`
              : isAr
              ? `خط ${l + 1} - مرحلة ${s + 1}`
              : `L${l + 1} Stage ${s + 1}`,
            layer: isLast ? 'pack' : isQc ? 'test' : 'assembly',
            cx: Number(sx.toFixed(1)),
            cy: Number(sy.toFixed(1)),
            w: Number(stW.toFixed(2)),
            h: 1.3,
          });
        }
      } else {
        items.push({
          label: isAr ? `محطة فحص وتغليف خط ${l + 1}` : `QC & Packaging Line ${l + 1}`,
          layer: 'pack',
          cx: Number((lineStartX + lineLen + 2.2).toFixed(1)),
          cy: Number(ly.toFixed(1)),
          w: 2.4,
          h: 2.0,
        });
      }
    }
  }

  // If the user explicitly requested more total machines than line stations (e.g., "45 stations total, 60 machines"),
  // place the remaining dedicated process machines in a north feeder machining bay so the requested machine count is honoured.
  const preAuxZoneCount = items.filter((it) => it.layer.startsWith('zone_')).length;
  const preAuxConvCount = items.filter((it) => it.layer === 'conveyor' || it.layer === 'roller_conveyor').length;
  const preAuxRackCount = items.filter((it) => it.layer === 'rack').length;
  const preAuxMachineCount = Math.max(0, items.length - preAuxZoneCount - preAuxConvCount - preAuxRackCount);
  if (rawTotalMachines !== undefined && rawTotalMachines > preAuxMachineCount) {
    const extraNeeded = Math.min(200, rawTotalMachines - preAuxMachineCount);
    const cols = Math.max(4, Math.min(20, Math.floor((coreSpanX - 4) / 4.2)));
    const stepX = Math.max(3.2, (coreSpanX - 4) / cols);
    const auxStartY = Math.max(4.0, coreY0 - 2.0);
    for (let m = 0; m < extraNeeded; m++) {
      const col = m % cols;
      const row = Math.floor(m / cols);
      items.push({
        label: isAr ? `ماكينة تغذية مساعدة ${m + 1}` : `Feeder Process Machine ${m + 1}`,
        layer: 'cnc',
        cx: Number((coreX0 + 2 + col * stepX).toFixed(1)),
        cy: Number(Math.min(hallW - 4, auxStartY + row * 3.6).toFixed(1)),
        w: 2.2,
        h: 1.8,
      });
    }
  }

  // Exact counts for headline replyText so it NEVER contradicts the build card below!
  const zoneCount = items.filter((it) => it.layer.startsWith('zone_')).length;
  const convCount = items.filter((it) => it.layer === 'conveyor' || it.layer === 'roller_conveyor').length;
  const rackCount = items.filter((it) => it.layer === 'rack').length;
  const machineCount = Math.max(0, items.length - zoneCount - convCount - rackCount);

  const DES_MAX_ROUTED_STAGES = 120;
  const builtLineStations = linesCount * appliedStationsPerLine;
  const simulatedLineStations = Math.min(builtLineStations, DES_MAX_ROUTED_STAGES);
  const desStageCapTriggered = builtLineStations > DES_MAX_ROUTED_STAGES;
  const requestedTotalStagesForAudit =
    rawTotalStations ??
    (desStageCapTriggered && rawStagesPerLine !== undefined
      ? Math.max(1, linesCount) * rawStagesPerLine
      : undefined);
  const hasExplicitCapacityConstraint =
    requestedCycleTimeSec !== undefined ||
    (requestedWorkers !== undefined && requestedWorkers < simulatedLineStations);
  const effectiveCycleForCap = requestedCycleTimeSec ?? 46;
  const effectiveWorkersForCap = requestedWorkers ?? simulatedLineStations;
  const estimatedMaxAchievablePerShift =
    requestedTargetUnits !== undefined && hasExplicitCapacityConstraint
      ? estimatePhysicalShiftCapacityUnits({
          scheduledShiftSec: 27000,
          stageCount: Math.max(1, simulatedLineStations),
          avgStageCycleSec: effectiveCycleForCap,
          workerCount: Math.max(1, effectiveWorkersForCap),
          parallelLines: Math.max(1, linesCount),
        })
      : undefined;

  const { parameterAudit, suppressAuditPassedBadge, noticeAr: clampedLineAr, noticeEn: clampedLineEn } =
    buildConstraintEchoAudit({
      isAr,
      ...(hallDimMatch
        ? {
            requestedHall: { lengthM: rawHallL, widthM: rawHallW },
            appliedHall: { lengthM: hallL, widthM: hallW },
          }
        : {}),
      ...(rawNumLines !== undefined ? { requestedLines: rawNumLines, appliedLines: linesCount } : {}),
      ...(rawStagesPerLine !== undefined
        ? { requestedStagesPerLine: rawStagesPerLine, appliedStagesPerLine: appliedStationsPerLine }
        : {}),
      ...(requestedTotalStagesForAudit !== undefined
        ? {
            requestedTotalStages: requestedTotalStagesForAudit,
            appliedTotalStages: simulatedLineStations,
            ...(desStageCapTriggered
              ? {
                  stageClampReason: isAr
                    ? `الحد الأقصى لمسار المحاكاة ${DES_MAX_ROUTED_STAGES} مرحلة — تم وضع ${builtLineStations} محطة وربط ${simulatedLineStations} في المحاكاة`
                    : `DES simulation routes up to ${DES_MAX_ROUTED_STAGES} stages — placed ${builtLineStations} stations, routed ${simulatedLineStations} in simulation`,
                }
              : {}),
          }
        : {}),
      ...(rawTotalMachines !== undefined
        ? { requestedMachines: rawTotalMachines, appliedMachines: machineCount }
        : {}),
      ...(rawWorkers !== undefined && requestedWorkers !== undefined
        ? {
            requestedWorkers: rawWorkers,
            appliedWorkers: requestedWorkers,
            workerClampReason: isAr ? 'الحد الأقصى 500 عامل' : 'Clamped to 500 workers max',
          }
        : {}),
      ...(requestedCycleTimeSec !== undefined
        ? { requestedCycleTimeSec, appliedCycleTimeSec: requestedCycleTimeSec }
        : {}),
      ...(rawShifts !== undefined && requestedShifts !== undefined
        ? { requestedShifts: rawShifts, appliedShifts: requestedShifts }
        : {}),
      ...(rawTargetUnits !== undefined && requestedTargetUnits !== undefined
        ? {
            requestedTargetUnits: rawTargetUnits,
            appliedTargetUnits: requestedTargetUnits,
            targetPeriod,
            estimatedMaxAchievablePerShift,
          }
        : {}),
    });

  const product = detectProductProfile(norm);
  const factoryName = isAr
    ? `مخطط المصنع المتكامل (${hallL}م × ${hallW}م)`
    : `${product.industryType} Master Plant (${hallL}m × ${hallW}m)`;

  const specPartsAr: string[] =
    builtLineStations > 0 && builtLineStations !== machineCount
      ? [`${builtLineStations} محطة (${machineCount} ماكينة)`, `${convCount} سيور ناقلة`, `${zoneCount} مناطق`]
      : [`${machineCount} ماكينة/مرحلة`, `${convCount} سيور ناقلة`, `${zoneCount} مناطق`];
  const specPartsEn: string[] =
    builtLineStations > 0 && builtLineStations !== machineCount
      ? [`${builtLineStations} stages (${machineCount} machines)`, `${convCount} conveyors`, `${zoneCount} zones`]
      : [`${machineCount} machines/stages`, `${convCount} conveyors`, `${zoneCount} zones`];
  if (requestedWorkers) {
    specPartsAr.push(`${requestedWorkers} عامل`);
    specPartsEn.push(`${requestedWorkers} workers`);
  }
  if (requestedShifts) {
    specPartsAr.push(`${requestedShifts} ورديات`);
    specPartsEn.push(`${requestedShifts} shifts`);
  }
  if (requestedTargetUnits) {
    const pAr = targetPeriod === 'shift' ? 'وحدة/وردية' : 'وحدة/يوم';
    const pEn = targetPeriod === 'shift' ? 'units/shift' : 'units/day';
    specPartsAr.push(`مستهدف ${requestedTargetUnits.toLocaleString()} ${pAr}`);
    specPartsEn.push(`target ${requestedTargetUnits.toLocaleString()} ${pEn}`);
  }

  const targetPerShiftForAction =
    requestedTargetUnits !== undefined
      ? targetPeriod === 'day' && requestedShifts && requestedShifts > 1
        ? Math.max(10, Math.round(requestedTargetUnits / requestedShifts))
        : requestedTargetUnits
      : undefined;

  return {
    replyText: isAr
      ? `تم بناء مخطط المصنع الكبير (${hallL}م × ${hallW}م): ${specPartsAr.join('، ')} — جاهز للعرض 2D و3D والتجوّل والمحاكاة!${clampedLineAr}`
      : `Built multi-department factory master plan (${hallL}m × ${hallW}m): ${specPartsEn.join(', ')} — ready for 2D/3D walkthrough and simulation!${clampedLineEn}`,
    parameterAudit,
    suppressAuditPassedBadge,
    actions: [
      {
        type: 'build_master_plan',
        factoryName,
        lengthM: hallL,
        widthM: hallW,
        heightM: hallL >= 100 ? 9.5 : 7.5,
        industryType: product.industryType,
        description: userMessage.trim().slice(0, 320),
        workerCount: requestedWorkers,
        shiftCount: requestedShifts,
        targetUnitsPerShift: targetPerShiftForAction,
        cycleTimeSec: requestedCycleTimeSec,
        items,
      },
      { type: 'run_simulation' },
    ],
  };
}

/**
 * Item 16: Detects vague/underspecified factory creation prompts (e.g. "عايز مصنع", "build me a line for my factory")
 * that carry no buildable numbers or equipment specs, so the assistant asks for missing parameters
 * instead of silently replacing the open project or dumping another project's report!
 */
export function isAmbiguousFactoryBuildRequest(prompt: string): boolean {
  const norm = normalizePromptText(prompt).trim();
  if (!norm) return true;
  const hasWantFactory =
    /(?:عايز|عاوز|أريد|اريد|محتاج|ابني|ابنِ|اعمل|صمم|انشئ|أنشئ|ممكن\s*تعمل|build|create|design|make|want|need|new)\s*(?:لي|لى|a|an|me\s+a)?\s*(?:مصنع|خط(?:\s*(?:إنتاج|انتاج|تجميع))?|factory|plant|(?:(?:production|assembly|manufacturing)\s+)?line)(?=$|[\s.,!؟?؛:()\-])/i.test(
      norm
    );
  if (!hasWantFactory) return false;
  const hasAnyNumber = /\d/.test(norm);
  const hasSpecificEquipOrProduct =
    /(?:لحام|مكبس|مكابس|تناي|حقن|بلاستيك|ايبوكسي|دهان|ميكروويف|مبرد|مبردات|غسال|ثلاج|تكييف|cnc|مخرط|فريز|ليزر|سير|welder|press|injection|epoxy|microwave|cooler|cnc|lathe|conveyor|belt)/i.test(
      norm
    );
  return !hasAnyNumber && !hasSpecificEquipOrProduct;
}

function buildOfflineConsultantReply(
  userMessage: string,
  project: ProjectData,
  validationIssues: ValidationIssue[],
  isAr: boolean
): ConsultantTurnOutcome {
  // 0. Item 16: Ambiguous build request with no parameters -> ask for missing specs instead of replacing open project!
  if (isAmbiguousFactoryBuildRequest(userMessage)) {
    return {
      replyText: isAr
        ? `أكيد! عشان أصمملك مصنع أو خط إنتاج دقيق فعلاً بدون افتراضات عشوائية أو استبدال المشروع المفتوح، قولّي المواصفات دي:\n• **أبعاد الصالة** (الطول × العرض بالمتر، مثلاً 120×60م)\n• **عدد الخطوط وعدد المراحل في كل خط** (مثلاً 2 خط × 15 مرحلة)\n• **عدد العمال** و **عدد الورديات** (مثلاً 40 عامل، ورديتين)\n• **المستهدف الإنتاجي وفترته** (مثلاً 1,000 وحدة/وردية) ونوع المنتج أو الماكينات.`
        : `I can build that for you — please share the missing parameters so I do not invent numbers or overwrite your currently open project:\n• **Hall dimensions** (L × W in meters, e.g. 120m × 60m)\n• **Number of lines & stages per line** (e.g. 2 lines × 15 stages)\n• **Workers & shifts** (e.g. 40 workers, 2 shifts)\n• **Target output & period** (e.g. 1,000 units/shift) and main equipment/product type.`,
      engineUsed: 'offline_smart',
    };
  }

  // 1. Check live agentic app-control commands first (Monte Carlo, TOC, apply fix, SMED, shift, nav)
  const agentic = detectOfflineAgenticCommands(userMessage, project, isAr);
  if (agentic) {
    return {
      replyText: agentic.replyText,
      engineUsed: 'offline_smart',
      actions: agentic.actions,
    };
  }

  // 2a. Check if user described a LARGE multi-department / whole-plant master plan -> build_master_plan!
  const megaPlan = tryParseLargeMultiDeptPromptOffline(userMessage, isAr);
  if (megaPlan) {
    return {
      replyText: megaPlan.replyText,
      engineUsed: 'offline_smart',
      actions: megaPlan.actions,
      parameterAudit: megaPlan.parameterAudit,
      suppressAuditPassedBadge: megaPlan.suppressAuditPassedBadge,
    };
  }

  // 2b. If user is describing / requesting a brand-new single production line build -> emit build_factory + run_simulation!
  if (looksLikeBuildRequest(userMessage)) {
    const normPrompt = normalizePromptText(userMessage);
    const bp = parsePromptOfflineToBlueprint(userMessage);
    const compiled = compileBlueprintToProject(bp);
    const hl = summarizeHighlights(bp, compiled);

    // Item 6 + User Retest #1 + R3 + R5: Audit EVERY explicitly requested parameter via the single shared helper
    const reqLenMatch =
      normPrompt.match(/(?:line|conveyor|belt|سير|خط)[^.,،\n]{0,35}?(\d{2,3}(?:\.\d+)?)\s*(?:m\b|meters?|متر)(?:\s*long\b)?/i) ||
      normPrompt.match(/(\d{2,3}(?:\.\d+)?)\s*(?:m\b|meters?|متر)\s*(?:long\b|سير|خط|conveyor|belt)/i);
    const reqStageMatch = normPrompt.match(
      /(?:علي[هة]|به|في[هة]|with|has)?\s*(\d{1,3})\s*(?:مرحل[ةه]|مراحل|محط[ةه]|محطات|stages?|stations?)/i
    );
    const reqWorkerMatch = normPrompt.match(/(\d{1,3})\s*(?:عامل|عمال|مشغل|مشغلين|workers?|operators?)/i);
    const reqCycleMatch =
      normPrompt.match(/(\d{1,4}(?:\.\d+)?)\s*(?:ثاني[ةه]|ثوان|seconds?|sec\b|s\b)\s*(?:cycle(?:\s*time)?)/i) ||
      normPrompt.match(
        /(?:cycle\s*time|زمن\s*(?:دور[ةه]\s*(?:التشغيل)?|المرحل[ةه]|الدور[ةه]))\s*(?:حوالي|حوالى|تقريباً|تقريبا|:|=|of|is)?\s*(\d{1,4}(?:\.\d+)?)\s*(?:ثاني[ةه]|ثوان|seconds?|sec\b|s\b)?/i
      );
    const reqTargetMatch = normPrompt
      .replace(/(\d),(\d{3})/g, '$1$2')
      .match(/(?:target(?:ing)?|output|هدف|المستهدف)\s*(?::|=|of)?\s*(\d{2,6})/i);
    const reqSt = reqStageMatch ? Number(reqStageMatch[1]) : undefined;
    const reqW = reqWorkerMatch ? Number(reqWorkerMatch[1]) : undefined;
    const reqCycleSec = reqCycleMatch ? Math.max(1, Math.min(600, Number(reqCycleMatch[1]))) : undefined;
    const reqT = reqTargetMatch ? Number(reqTargetMatch[1]) : undefined;

    const shiftDurSec = compiled.simulationConfig.shifts[0]?.durationSec ?? compiled.simulationConfig.durationSec ?? 28800;
    const shiftBreakSec = (compiled.simulationConfig.shifts[0]?.breaks || []).reduce((acc, b) => acc + (b.durationSec || 0), 0);
    const scheduledShiftSec = Math.max(600, shiftDurSec - shiftBreakSec);
    const avgStageCycleSec =
      compiled.stages.length > 0
        ? compiled.stages.reduce(
            (sum, s) => sum + (s.processingTimeSec || 0) + (s.loadingTimeSec || 0) + (s.unloadingTimeSec || 0),
            0
          ) / compiled.stages.length
        : 30;
    const estimatedMaxAchievablePerShift =
      reqT !== undefined
        ? estimatePhysicalShiftCapacityUnits({
            scheduledShiftSec,
            stageCount: Math.max(1, compiled.stages.length),
            avgStageCycleSec,
            workerCount: Math.max(1, compiled.workers.length),
            parallelLines: 1,
          })
        : undefined;
    const targetPeriod: 'shift' | 'day' | undefined =
      reqT !== undefined
        ? /(?:\bper\s+(?:\d+\s*-?\s*hour\s+)?shift\b|\/shift\b|في\s*الوردية|بالوردية|\/وردية)/i.test(normPrompt)
          ? 'shift'
          : /(?:\bper\s+day\b|\bdaily\b|\/day\b|يومياً|في\s*اليوم|\/يوم)/i.test(normPrompt)
          ? 'day'
          : 'shift'
        : undefined;

    const { parameterAudit, suppressAuditPassedBadge, noticeAr: clampNoticeAr, noticeEn: clampNoticeEn } =
      buildConstraintEchoAudit({
        isAr,
        ...(reqLenMatch
          ? {
              requestedLineLengthM: Number(reqLenMatch[1]),
              appliedLineLengthM: compiled.productionLines[0]?.totalLengthM ?? compiled.factory.lengthM,
              appliedHall: { lengthM: compiled.factory.lengthM, widthM: compiled.factory.widthM },
            }
          : {}),
        ...(reqSt !== undefined
          ? {
              requestedTotalStages: reqSt,
              appliedTotalStages: compiled.stages.length,
              stageClampReason:
                reqSt > 60
                  ? isAr
                    ? `الحد الأقصى للخط الفردي 60 مرحلة — تم بناء ${compiled.stages.length} مرحلة (استخدم خطوط متعددة لمراحل أكثر)`
                    : `Single-line builder max is 60 stages — clamped to ${compiled.stages.length} stages`
                  : undefined,
            }
          : {}),
        ...(reqW !== undefined ? { requestedWorkers: reqW, appliedWorkers: compiled.workers.length } : {}),
        ...(reqCycleSec !== undefined
          ? { requestedCycleTimeSec: reqCycleSec, appliedCycleTimeSec: Number(avgStageCycleSec.toFixed(1)) }
          : {}),
        ...(reqT !== undefined
          ? {
              requestedTargetUnits: reqT,
              appliedTargetUnits: bp.targetDailyUnits,
              targetPeriod,
              appliedShifts: Math.max(1, compiled.simulationConfig.shifts.length),
              estimatedMaxAchievablePerShift,
            }
          : {}),
      });

    const replyText = isAr
      ? `تم تصميم وبناء "${compiled.name}" (${compiled.stages.length} مرحلة، ${compiled.workers.length} عامل) وتشغيل المحاكاة تلقائياً!${clampNoticeAr}`
      : `Built "${compiled.name}" (${compiled.stages.length} stages, ${compiled.workers.length} workers) and triggered a live simulation!${clampNoticeEn}`;
    return {
      replyText,
      engineUsed: 'offline_smart',
      actions: [{ type: 'build_factory', blueprint: bp }, { type: 'run_simulation' }],
      parameterAudit,
      suppressAuditPassedBadge,
      generated: {
        blueprint: bp,
        project: compiled,
        engineUsed: 'offline_smart',
        parsedHighlightsEn: hl.en,
        parsedHighlightsAr: hl.ar,
      },
    };
  }

  // 3. Otherwise act as an offline live-telemetry Industrial Consultant answering report/KPI/usage questions
  const res = project.lastSimulationResult;
  const norm = normalizePromptText(userMessage);
  const errCount = validationIssues.filter((i) => i.severity === 'error').length;

  if (!res) {
    return {
      replyText: isAr
        ? `المشروع المفتوح حالياً هو "${project.name}" (${project.stages.length} مرحلة، ${project.workers.length} عامل، ${errCount} أخطاء). شغّلتلك المحاكاة دلوقتي عشان تطلع الأرقام فوراً وبعدها اسألني عن أي تقرير!`
        : `Current project "${project.name}" has ${project.stages.length} stages, ${project.workers.length} workers, and ${errCount} errors. Running a full shift simulation for you right now so we can inspect the numbers!`,
      engineUsed: 'offline_smart',
      actions: [{ type: 'run_simulation' }],
    };
  }

  const yam = computeYamazumiBalance(project, res);
  const fp = computeFactoryPhysicsAnalysis(project, res);
  const econ = computeShiftEconomics(project, res);
  const bn = res.stageAnalytics.find((s) => s.isBottleneck);

  if (/خنق|اختناق|bottleneck|ماكين/i.test(norm)) {
    return {
      replyText: isAr
        ? `نقطة الخنق الحالية في "${project.name}" هي: ${res.kpis.bottleneckStageName || '-'}.\n• السبب المباشر من المحرك: ${bn?.bottleneckReasonDetailAr || `نسبة تشغيل ${bn?.utilizationPct.toFixed(1)}% وتوقفات ${bn?.downPct.toFixed(1)}%`}.\n• لو عاوزني أشغّلك Monte Carlo و TOC Optimizer وأطبّقلك تحسين على نقطة الخنق مباشرة قدامك، قولّي: "شغل Monte Carlo واعمل اقتراحك"!`
        : `Active bottleneck in "${project.name}": ${res.kpis.bottleneckStageName || '-'}.\n• Root cause: ${bn?.bottleneckReasonDetail || `Utilization ${bn?.utilizationPct.toFixed(1)}%, downtime ${bn?.downPct.toFixed(1)}%`}.\n• Tell me "Run Monte Carlo and apply your recommendation" and I will execute it live for you!`,
      engineUsed: 'offline_smart',
    };
  }

  if (/استخدم|ازاي|إزاي|شرح\s*البرنامج|how\s*to\s*use|guide|ابدأ/i.test(norm)) {
    return {
      replyText: isAr
        ? `أبسط طريقة لاستخدام MK LineSim في 4 خطوات:\n1) فعّل زرار الوضع المرشد فوق عشان يبسطلك القائمة لـ 5 شاشات بس.\n2) في تخطيط الخط (Layout) اتأكد إن التحقق الهندسي أخضر (0 تنبيه) واضغط تشغيل الوردية كاملة.\n3) في التحليلات (Analytics) ركّز على 3 أرقام: الإنتاج السليم (${res.kpis.goodUnits})، كفاءة OEE (${(res.kpis.oeePct ?? 0).toFixed(1)}%)، ونقطة الخنق (${res.kpis.bottleneckStageName || '-'}).\n4) وتقدر تطلب مني هنا مباشرة: "شغل Monte Carlo واعمل اقتراحك" وأنا أنفّذهولك لايف قدامك!`
        : `Simplest 4-step workflow in MK LineSim:\n1) Toggle Guided Mode at the top to simplify the sidebar to 5 core tabs.\n2) In Layout, confirm 0 validation issues and click Run Full Shift.\n3) In Analytics, check Good Units (${res.kpis.goodUnits}), OEE (${(res.kpis.oeePct ?? 0).toFixed(1)}%), and Bottleneck (${res.kpis.bottleneckStageName || '-'}).\n4) Or simply tell me here: "Run Monte Carlo and apply your recommendation" and I will execute it live!`,
      engineUsed: 'offline_smart',
    };
  }

  const currency = project.economics?.currency || 'EGP';
  return {
    replyText: isAr
      ? `ملخص تقرير مشروع "${project.name}" الحالي:\n• الإنتاج السليم: ${res.kpis.goodUnits.toLocaleString()} وحدة (${res.kpis.hourlyOutput.toFixed(1)} وحدة/ساعة) | الهالك: ${res.kpis.defectiveUnits}.\n• كفاءة الخط OEE: ${(res.kpis.oeePct ?? 0).toFixed(1)}% | كفاءة توازن الخط (LBE): ${yam.lineBalanceEfficiencyPct.toFixed(1)}% (Takt = ${yam.taktTimeSec.toFixed(1)}ث).\n• نقطة الخنق: ${res.kpis.bottleneckStageName || '-'} (${bn?.bottleneckReasonDetailAr || ''}).\n• فيزياء المصنع: زمن التصنيع الخام T₀ = ${(fp.rawProcessTimeSec / 60).toFixed(1)} دقيقة | المخزون الحرج W₀ = ${fp.criticalWip.toFixed(1)} | المخزون الفعلي WIP = ${fp.actualAvgWip.toFixed(1)}.\n• اقتصاديات الوردية: تكلفة الوحدة ${econ.unitProductionCost.toFixed(2)} ${currency} | صافي ربح الوردية ${Math.round(econ.shiftNetProfit).toLocaleString()} ${currency}.\n\nقولّي مثلاً: "شغل Monte Carlo واعمل اقتراحك" عشان أنفّذ التحليل والتحسين مباشرة قدامك!`
      : `Live Report Summary for "${project.name}":\n• Good Output: ${res.kpis.goodUnits.toLocaleString()} units (${res.kpis.hourlyOutput.toFixed(1)} u/hr) | Scrap: ${res.kpis.defectiveUnits}.\n• OEE: ${(res.kpis.oeePct ?? 0).toFixed(1)}% | Line Balance (LBE): ${yam.lineBalanceEfficiencyPct.toFixed(1)}% (Takt ${yam.taktTimeSec.toFixed(1)}s).\n• Bottleneck: ${res.kpis.bottleneckStageName || '-'} (${bn?.bottleneckReasonDetail || ''}).\n• Factory Physics: T₀ = ${(fp.rawProcessTimeSec / 60).toFixed(1)}m | Critical WIP W₀ = ${fp.criticalWip.toFixed(1)} | Actual WIP = ${fp.actualAvgWip.toFixed(1)}.\n• Economics: Unit Cost ${econ.unitProductionCost.toFixed(2)} ${currency} | Shift Profit ${Math.round(econ.shiftNetProfit).toLocaleString()} ${currency}.`,
    engineUsed: 'offline_smart',
  };
}

/**
 * Parses Gemini Consultant JSON responses and cleanly salvages truncated large-factory
 * `actions` or `build_master_plan.items` payloads if the model hit output token limits mid-stream!
 */
export function parsePossiblyTruncatedConsultantJson(rawText: string): {
  reply?: string;
  action?: string;
  blueprint?: Partial<AiLineBlueprint>;
  actions?: unknown[];
} | null {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  if (firstBrace < 0) return null;

  const lastBrace = cleaned.lastIndexOf('}');
  if (lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as {
        reply?: string;
        action?: string;
        blueprint?: Partial<AiLineBlueprint>;
        actions?: unknown[];
      };
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Fall through to truncated recovery
    }
  }

  const slice = cleaned.slice(firstBrace);
  const replyMatch = slice.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const reply = replyMatch
    ? replyMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"')
    : undefined;

  // Case 1: Truncated inside a `build_master_plan` action's `"items": [...]`
  if (/"type"\s*:\s*"build_master_plan"/.test(slice)) {
    const fnMatch = slice.match(/"factoryName"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    const lMatch = slice.match(/"lengthM"\s*:\s*(\d+(?:\.\d+)?)/);
    const wMatch = slice.match(/"widthM"\s*:\s*(\d+(?:\.\d+)?)/);
    const hMatch = slice.match(/"heightM"\s*:\s*(\d+(?:\.\d+)?)/);
    const itemsKeyIdx = slice.search(/"items"\s*:\s*\[/);
    if (itemsKeyIdx >= 0) {
      const arrStart = slice.indexOf('[', itemsKeyIdx);
      const items: unknown[] = [];
      let inStr = false;
      let esc = false;
      let depth = 0;
      let objStart = -1;
      for (let i = arrStart + 1; i < slice.length; i++) {
        const ch = slice[i];
        if (esc) {
          esc = false;
          continue;
        }
        if (ch === '\\' && inStr) {
          esc = true;
          continue;
        }
        if (ch === '"') {
          inStr = !inStr;
          continue;
        }
        if (inStr) continue;
        if (ch === '{') {
          if (depth === 0) objStart = i;
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0 && objStart >= 0) {
            try {
              items.push(JSON.parse(slice.slice(objStart, i + 1)));
            } catch {
              // ignore partial trailing object
            }
            objStart = -1;
          }
        } else if (ch === ']' && depth === 0) {
          break;
        }
      }
      if (items.length > 0) {
        return {
          reply,
          actions: [
            {
              type: 'build_master_plan',
              factoryName: fnMatch ? fnMatch[1].replace(/\\"/g, '"') : 'AI Master Plant',
              lengthM: lMatch ? Number(lMatch[1]) : 120,
              widthM: wMatch ? Number(wMatch[1]) : 80,
              heightM: hMatch ? Number(hMatch[1]) : undefined,
              items,
            },
            { type: 'run_simulation' },
          ],
        };
      }
    }
  }

  // Case 2: Truncated inside top-level `"actions": [...]` — salvage all completed action objects
  const actionsKeyIdx = slice.search(/"actions"\s*:\s*\[/);
  if (actionsKeyIdx >= 0) {
    const arrStart = slice.indexOf('[', actionsKeyIdx);
    const recoveredActions: unknown[] = [];
    let inStr = false;
    let esc = false;
    let depth = 0;
    let objStart = -1;
    for (let i = arrStart + 1; i < slice.length; i++) {
      const ch = slice[i];
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === '\\' && inStr) {
        esc = true;
        continue;
      }
      if (ch === '"') {
        inStr = !inStr;
        continue;
      }
      if (inStr) continue;
      if (ch === '{') {
        if (depth === 0) objStart = i;
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0 && objStart >= 0) {
          try {
            recoveredActions.push(JSON.parse(slice.slice(objStart, i + 1)));
          } catch {
            // ignore incomplete trailing action
          }
          objStart = -1;
        }
      } else if (ch === ']' && depth === 0) {
        break;
      }
    }
    if (recoveredActions.length > 0) {
      return { reply, actions: recoveredActions };
    }
  }

  return null;
}

function sanitizeGeminiActions(rawActions: unknown, userMessage: string): AiAppCommand[] {
  if (!Array.isArray(rawActions)) return [];
  const validTypes = new Set<AiAppCommand['type']>([
    'navigate',
    'run_simulation',
    'run_monte_carlo',
    'run_toc_optimizer',
    'reshape_layout',
    'rotate_layout',
    'move_object',
    'batch_transform_objects',
    'add_object',
    'delete_object',
    'add_zone',
    'update_zone',
    'delete_zone',
    'add_worker',
    'remove_worker',
    'add_stage',
    'remove_stage',
    'update_factory_hall',
    'update_product',
    'update_economics',
    'auto_fix_layout',
    'audit_model',
    'apply_stage_patch',
    'apply_global_patch',
    'save_scenario',
    'build_factory',
    'build_master_plan',
    'toggle_guided_mode',
    'toggle_spaghetti_overlay',
    'toggle_walk_mode',
    'set_language',
    'export_executive_pdf',
  ]);
  const out: AiAppCommand[] = [];
  for (const item of rawActions.slice(0, 120)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const t = rec.type as AiAppCommand['type'];
    if (!validTypes.has(t)) continue;
    if (t === 'build_factory' && rec.blueprint && typeof rec.blueprint === 'object') {
      const fallbackBp = parsePromptOfflineToBlueprint(userMessage);
      out.push({
        type: 'build_factory',
        blueprint: sanitizeGeminiBlueprint(rec.blueprint as Partial<AiLineBlueprint>, fallbackBp),
      });
    } else if (t === 'build_master_plan' && Array.isArray(rec.items) && rec.items.length > 0) {
      const cleanItems: AiMasterPlanItem[] = rec.items
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .filter((x) => Number.isFinite(Number(x.cx)) && Number.isFinite(Number(x.cy)))
        .slice(0, 400)
        .map((x) => ({
          label: String(x.label || '').trim() || 'Equipment',
          layer: String(x.layer || 'machine'),
          cx: Number(x.cx),
          cy: Number(x.cy),
          w: Math.max(0.6, Number(x.w) || 2.2),
          h: Math.max(0.5, Number(x.h) || 1.6),
          rotationDeg: Number.isFinite(Number(x.rotationDeg)) ? Number(x.rotationDeg) : 0,
        }));
      if (cleanItems.length > 0) {
        out.push({
          type: 'build_master_plan',
          factoryName: String(rec.factoryName || 'AI Mega Factory Master Plan').trim(),
          lengthM: Math.max(16, Math.min(600, Number(rec.lengthM) || 100)),
          widthM: Math.max(12, Math.min(400, Number(rec.widthM) || 60)),
          heightM: Number(rec.heightM) >= 4 ? Number(rec.heightM) : undefined,
          industryType: typeof rec.industryType === 'string' ? rec.industryType : undefined,
          description: typeof rec.description === 'string' ? rec.description : undefined,
          items: cleanItems,
        });
      }
    } else {
      out.push(rec as unknown as AiAppCommand);
    }
  }
  return out;
}

/**
 * Multi-turn continuous Agentic AI Industrial Consultant + Live App Controller.
 * Uses the user's verified Gemini model with 503/429 auto-retry + failover + 65K maxOutputTokens + truncated JSON recovery,
 * and falls back gracefully to the built-in offline agentic engine (including multi-department mega-factories).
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
      const postWithTokens = (maxTokens: number) =>
        fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: CONSULTANT_SYSTEM_PROMPT }] },
            contents,
            generationConfig: {
              temperature: 0.25,
              maxOutputTokens: maxTokens,
              responseMimeType: 'application/json',
            },
          }),
        });

      const preferredMaxTokens = /1\.5|2\.0-flash-lite/i.test(modelId) ? 8192 : 65536;
      let resp = await postWithTokens(preferredMaxTokens);
      if (resp.status === 400 && preferredMaxTokens > 8192) {
        resp = await postWithTokens(8192);
      }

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
          if (st === 503 || st === 429) {
            await new Promise((r) => setTimeout(r, 900));
            payload = await callModel(chosenModel);
          } else {
            throw firstErr;
          }
        }

        const rawText = (payload.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text || '')
          .join('\n')
          .trim();
        const failoverNote =
          idx > 0
            ? isAr
              ? `تم التحويل تلقائياً إلى ${chosenModel} بسبب ضغط مؤقت على ${primaryModel}.`
              : `Auto-switched to ${chosenModel} due to temporary high demand on ${primaryModel}.`
            : undefined;

        const parsed = parsePossiblyTruncatedConsultantJson(rawText);
        if (!parsed) {
          // If Gemini emitted non-JSON prose on a large factory request, rescue with offline mega-plan builder!
          const rescuedMega = tryParseLargeMultiDeptPromptOffline(userMessage, isAr);
          if (rescuedMega) {
            return {
              replyText: rescuedMega.replyText,
              engineUsed: 'gemini_api',
              modelUsed: chosenModel,
              actions: rescuedMega.actions,
              warningNote: failoverNote,
            };
          }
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
            ? 'تم تنفيذ طلبك مباشرة على البرنامج.'
            : 'Executed your request live in MK LineSim.';

        let actions = sanitizeGeminiActions(parsed.actions, userMessage);

        // Backward compatibility if Gemini used single action="build_factory" + blueprint
        if (actions.length === 0 && parsed.action === 'build_factory' && parsed.blueprint) {
          const fallbackBp = parsePromptOfflineToBlueprint(userMessage);
          actions = [
            { type: 'build_factory', blueprint: sanitizeGeminiBlueprint(parsed.blueprint, fallbackBp) },
            { type: 'run_simulation' },
          ];
        }

        // Safety net: if a Gemini model forgot to emit actions on a large multi-department factory request, rescue it!
        let finalReplyText = replyText;
        if (actions.length === 0) {
          const rescuedMega = tryParseLargeMultiDeptPromptOffline(userMessage, isAr);
          if (rescuedMega) {
            actions = rescuedMega.actions;
            if (
              /معنديش\s*صلاحية|كبير\s*جد|لا\s*أستطيع|cannot\s*build|too\s*large|don't\s*have\s*(?:access|permission|a\s*tool)/i.test(
                finalReplyText
              )
            ) {
              finalReplyText = rescuedMega.replyText;
            }
          }
        }
        const customLayout = parseCustomWingLayoutRequest(normalizePromptText(userMessage));
        if (
          customLayout &&
          !actions.some(
            (a) => a.type === 'reshape_layout' || a.type === 'rotate_layout' || a.type === 'batch_transform_objects'
          )
        ) {
          actions = [
            {
              type: 'reshape_layout',
              shape: customLayout.shape,
              orientationDeg: customLayout.orientationDeg,
              legCounts: customLayout.legCounts,
              supermarket: customLayout.supermarket,
              finishedGoodsLocation: customLayout.finishedGoodsLocation,
            },
            ...actions,
          ];
          if (!actions.some((a) => a.type === 'run_simulation')) {
            actions.push({ type: 'run_simulation' });
          }
        }
        if (actions.length === 0) {
          const detected = detectOfflineAgenticCommands(userMessage, project, isAr);
          if (detected && detected.actions.length > 0) {
            actions = detected.actions;
            if (
              /معنديش\s*صلاحية|مفيهاش\s*أمر|مفيهاش\s*حالياً|لا\s*أستطيع|cannot\s*click|don't\s*have\s*(?:access|permission|a\s*tool)/i.test(
                finalReplyText
              )
            ) {
              finalReplyText = detected.replyText;
            }
          }
        }

        return {
          replyText: finalReplyText,
          engineUsed: 'gemini_api',
          modelUsed: chosenModel,
          actions,
          warningNote: failoverNote,
        };
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error('Gemini request failed.');
        const st = (err as { status?: number })?.status;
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
