import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Cpu,
  KeyRound,
  Layers,
  Loader2,
  Sparkles,
  Wand2,
  X,
  BarChart3,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import {
  AiEngineMode,
  AiGenerationOutcome,
  buildExecutiveConsultingVerdict,
  generateFactoryFromPrompt,
} from '../../engineering/aiLineArchitect';
import { validateProject } from '../../simulation/validator';
import { SimulationResult } from '../../types/project';

interface AiLineArchitectModalProps {
  open: boolean;
  onClose: () => void;
}

const GEMINI_KEY_STORAGE = 'mk_linesim_gemini_api_key';
const GEMINI_MODEL_STORAGE = 'mk_linesim_gemini_model';

const EXAMPLE_PROMPTS = [
  {
    id: 'welding',
    labelAr: 'خط لحام صاج (7 ماكينات + سيور 3م + تغيير موديل)',
    labelEn: 'Sheet-Metal Welding Line (7 Welders + 3m Belts + Changeover)',
    textAr:
      'عندي خط لحام لكابينة ميكروويف 28 لتر، بيتكون من 1 تناية صاج، و 7 ماكينات لحام جنب بعض بينهم سير أوتوماتيك بحساس طوله 3 متر، وكل مرحلة فيها صاج جديد ماعدا ماكينة 5 و 7 تكميل لحام بدون صاج، وفي الآخر مرحلة فينش وصنفرة، والمنتج بيترص في عربيات بعجل 40 كابينة في العربية، الوردية 12 ساعة بالإضافي لهدف 1000 كابينة في اليوم، زمن الدورة 39.5 ثانية، الأعطال بسيطة، الهالك 0.5%، ولما بغير موديل بحتاج ساعة لتغيير البارات النحاس الأحمر في ماكينات اللحام.',
    textEn:
      '28L microwave cabinet welding line: 1 press brake, 7 spot welding machines connected by 3m automatic sensor conveyors, every stage adds a new sheet except machines 5 and 7 (finish weld only, no new sheet), followed by grinding & finishing, then stacked onto wheeled carts at 40 cabinets per cart. 12h shift targeting 1000 cabinets/day, 39.5s cycle time, low breakdowns, 0.5% scrap, and 60 min model changeover to swap red copper welding bars.',
  },
  {
    id: 'assembly',
    labelAr: 'خط تجميع أجهزة منزلية (6 محطات + فحص + تغليف)',
    labelEn: 'Home Appliance Assembly (6 Stations + QC + Packaging)',
    textAr:
      'خط تجميع مبرد هواء يتكون من 4 محطات تجميع متتالية بينهم سير طوله 2.5 متر، بعدها محطة فحص وجودة، وفي الآخر ماكينة تغليف نهائي. وردية 8 ساعات لهدف 450 وحدة في اليوم، زمن الدورة 55 ثانية، أعطال بسيطة، هالك 1%.',
    textEn:
      'Air cooler assembly line with 4 assembly workstations connected by 2.5m conveyors, 1 quality inspection station, and 1 final packaging machine. 8h shift targeting 450 units/day, 55s cycle time, low breakdowns, 1% scrap.',
  },
  {
    id: 'cnc',
    labelAr: 'خط تشغيل معادن CNC (4 ماكينات + فحص + رصّ بالتات)',
    labelEn: 'CNC Machining Line (4 CNCs + QC + 20/Pallet)',
    textAr:
      'خط تشغيل معادن يتكون من 4 ماكينات CNC بينهم سير 2 متر، بعدها مرحلة فحص وجودة، والمنتج النهائي بيترص على بالتات 20 قطعة في البالتة. وردية 8 ساعات لهدف 300 قطعة في اليوم، زمن الدورة 80 ثانية، أعطال متوسطة، هالك 0.8%.',
    textEn:
      'CNC machining line with 4 CNC machines connected by 2m conveyors, quality inspection, and palletizing 20 units per pallet. 8h shift targeting 300 units/day, 80s cycle time, medium breakdowns, 0.8% scrap.',
  },
];

export const AiLineArchitectModal: React.FC<AiLineArchitectModalProps> = ({ open, onClose }) => {
  const language = useAppStore((s) => s.language);
  const importProjectJson = useAppStore((s) => s.importProjectJson);
  const runFullShiftSimulation = useAppStore((s) => s.runFullShiftSimulation);
  const setActiveModule = useAppStore((s) => s.setActiveModule);
  const setViewportMode = useAppStore((s) => s.setViewportMode);

  const isAr = language === 'ar';

  const [mode, setMode] = useState<AiEngineMode>('offline_smart');
  const [apiKey, setApiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState('gemini-2.5-flash');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<AiGenerationOutcome | null>(null);
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [valErrors, setValErrors] = useState(0);

  useEffect(() => {
    if (!open) return;
    try {
      const savedKey = window.localStorage.getItem(GEMINI_KEY_STORAGE) || '';
      const savedModel = window.localStorage.getItem(GEMINI_MODEL_STORAGE) || 'gemini-2.5-flash';
      setApiKey(savedKey);
      setGeminiModel(savedModel);
      if (savedKey) setMode('gemini_api');
    } catch {
      // ignore storage errors
    }
  }, [open]);

  if (!open) return null;

  const saveGeminiSettings = (nextKey: string, nextModel: string) => {
    setApiKey(nextKey);
    setGeminiModel(nextModel);
    try {
      if (nextKey.trim()) window.localStorage.setItem(GEMINI_KEY_STORAGE, nextKey.trim());
      else window.localStorage.removeItem(GEMINI_KEY_STORAGE);
      window.localStorage.setItem(GEMINI_MODEL_STORAGE, nextModel);
    } catch {
      // ignore storage errors
    }
  };

  const handleGenerateAndBuild = async () => {
    if (!prompt.trim()) {
      setErrorMsg(
        isAr
          ? 'اكتب وصف خط الإنتاج الأول (أو اختار مثال جاهز من فوق).'
          : 'Please describe your production line first (or pick an example above).'
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setOutcome(null);
    setSimResult(null);

    try {
      const gen = await generateFactoryFromPrompt({
        prompt: prompt.trim(),
        mode,
        apiKey: mode === 'gemini_api' ? apiKey : undefined,
        model: geminiModel,
      });

      const issues = validateProject(gen.project);
      setValErrors(issues.filter((i) => i.severity === 'error').length);

      const imported = await importProjectJson(JSON.stringify(gen.project));
      if (!imported) {
        throw new Error(isAr ? 'فشل تحميل المشروع المولّد في البرنامج.' : 'Failed to load generated project.');
      }

      // Immediately run a full-shift simulation so KPIs & Consulting Verdict are live!
      runFullShiftSimulation();
      const latestResult = useAppStore.getState().project.lastSimulationResult || null;

      setOutcome(gen);
      setSimResult(latestResult);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Generation failed.');
    } finally {
      setBusy(false);
    }
  };

  const openResultIn = (mod: 'layout' | 'decisionLab' | 'analytics', vp?: '2d' | '3d') => {
    setActiveModule(mod);
    if (vp) setViewportMode(vp);
    onClose();
  };

  return (
    <div
      data-testid="ai-architect-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4"
    >
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-3 text-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">
                {isAr ? 'المهندس الذكي — AI Line Architect' : 'AI Line Architect — Prompt to 2D/3D Factory'}
              </h2>
              <p className="text-[11px] text-indigo-100 truncate">
                {isAr
                  ? 'اوصف خط إنتاجك بكلامك العادي والبرنامج هيرسمه 2D و 3D ويشغّل المحاكاة فوراً'
                  : 'Describe your line in plain Arabic or English — auto-builds a validated 2D/3D DES model'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:bg-white/15 transition-colors"
            title={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Engine Mode Selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="ai-mode-offline"
              onClick={() => setMode('offline_smart')}
              className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-start transition-colors ${
                mode === 'offline_smart'
                  ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                  : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800/50'
              }`}
            >
              <Cpu className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-neutral-900 dark:text-white">
                  {isAr ? 'المحرك الذكي الفوري (مجاني بدون مفتاح)' : 'Built-In Smart Engine (Free, No Key)'}
                </div>
                <div className="text-[11px] text-neutral-600 dark:text-neutral-400">
                  {isAr
                    ? 'يفهم العربي المصري والإنجليزي فوراً وأوفلاين بدون API Key'
                    : 'Instant offline Arabic & English factory parser with zero API key needed'}
                </div>
              </div>
            </button>

            <button
              type="button"
              data-testid="ai-mode-gemini"
              onClick={() => setMode('gemini_api')}
              className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-start transition-colors ${
                mode === 'gemini_api'
                  ? 'border-violet-500 bg-violet-50/70 dark:bg-violet-950/40'
                  : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800/50'
              }`}
            >
              <KeyRound className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-neutral-900 dark:text-white">
                  {isAr ? 'Google Gemini AI (بمفتاح AI Studio)' : 'Google Gemini AI (Bring Your Own Key)'}
                </div>
                <div className="text-[11px] text-neutral-600 dark:text-neutral-400">
                  {isAr
                    ? 'فهم متقدم لأي وصف معقّد — مفتاحك يتحفظ في متصفحك فقط'
                    : 'Deep understanding of complex free-form prompts (key stored locally only)'}
                </div>
              </div>
            </button>
          </div>

          {/* Gemini Key Settings (only when gemini_api selected) */}
          {mode === 'gemini_api' && (
            <div className="rounded-lg border border-violet-200 dark:border-violet-900/60 bg-violet-50/50 dark:bg-violet-950/25 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-violet-950 dark:text-violet-200">
                  {isAr ? 'مفتاح Gemini API (من Google AI Studio):' : 'Gemini API Key (from Google AI Studio):'}
                </label>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-medium text-violet-700 dark:text-violet-300 underline hover:opacity-80"
                >
                  {isAr ? 'احصل على مفتاح مجاني من AI Studio ↗' : 'Get a free key from AI Studio ↗'}
                </a>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => saveGeminiSettings(e.target.value, geminiModel)}
                  placeholder="AIzaSy..."
                  dir="ltr"
                  className="flex-1 min-w-[200px] rounded border border-violet-300 dark:border-violet-800 bg-white dark:bg-neutral-900 px-2.5 py-1.5 text-xs font-mono text-neutral-900 dark:text-neutral-100"
                />
                <select
                  value={geminiModel}
                  onChange={(e) => saveGeminiSettings(apiKey, e.target.value)}
                  className="rounded border border-violet-300 dark:border-violet-800 bg-white dark:bg-neutral-900 px-2 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                >
                  <option value="gemini-2.5-flash">gemini-2.5-flash (Fast)</option>
                  <option value="gemini-2.5-pro">gemini-2.5-pro (Deep)</option>
                </select>
              </div>
              <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                {isAr
                  ? 'خصوصية: المفتاح يُحفظ محلياً داخل متصفحك فقط ولا يُرسل إلا مباشرة إلى خادم Google Gemini. لو لم تضع مفتاحاً سيعمل المحرك الذكي الفوري تلقائياً.'
                  : 'Privacy: your key stays in your browser localStorage and is sent only to Google Gemini. Leave blank to auto-fallback to the built-in smart engine.'}
              </p>
            </div>
          )}

          {/* Quick Example Pills */}
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              {isAr ? 'أمثلة جاهزة للتجربة السريعة (اضغط لملء الوصف):' : 'Quick examples (click to fill):'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLE_PROMPTS.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  data-testid={`ai-example-${ex.id}`}
                  onClick={() => setPrompt(isAr ? ex.textAr : ex.textEn)}
                  className="rounded-full border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-2.5 py-1 text-[11px] font-medium text-neutral-700 dark:text-neutral-200 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors"
                >
                  {isAr ? ex.labelAr : ex.labelEn}
                </button>
              ))}
            </div>
          </div>

          {/* Prompt Textarea */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
              {isAr
                ? 'اوصف خط الإنتاج (الماكينات، السيور وطولها، زمن الدورة، ساعات الوردية، الهدف اليومي، الهالك، تغيير الموديل...):'
                : 'Describe your production line (machines, conveyors & length, cycle time, shift hours, daily target, scrap, changeover...):'}
            </label>
            <textarea
              data-testid="ai-prompt-input"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                isAr
                  ? 'مثال: خط لحام فيه 1 تناية صاج + 7 ماكينات لحام بينهم سير 3 متر، ماعدا 5 و 7 بدون صاج، ثم فينش ورصّ 40 كابينة/عربية، وردية 12 ساعة لهدف 1000 كابينة، زمن الدورة 39.5 ثانية، هالك 0.5%...'
                  : 'Example: Welding line with 1 press brake, 7 spot welders connected by 3m conveyors, finishing, 40/cart dispatch, 12h shift, 1000 units/day, 39.5s cycle, 0.5% scrap...'
              }
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-3 text-xs leading-relaxed text-neutral-900 dark:text-neutral-100 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          {/* Action Button */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              data-testid="ai-build-button"
              disabled={busy}
              onClick={handleGenerateAndBuild}
              className="flex items-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors cursor-pointer"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wand2 className="w-4 h-4" />
              )}
              <span>
                {busy
                  ? isAr
                    ? 'جاري تصميم الخط وتشغيل المحاكاة...'
                    : 'Compiling 2D/3D Factory & Simulating...'
                  : isAr
                  ? 'ابنِ الخط 2D و 3D وشغّل المحاكاة فوراً'
                  : 'Build 2D/3D Line & Simulate Now'}
              </span>
            </button>

            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {isAr
                ? '✓ رصّ هندسي أوتوماتيك بدون تداخل (0 أخطاء تحقق)'
                : '✓ Collision-free parametric compiler (0 layout errors)'}
            </span>
          </div>

          {/* Error Display */}
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-800 dark:text-red-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Live Compiled Output + Simulation KPIs + Consulting Verdict */}
          {outcome && (
            <div
              data-testid="ai-build-result"
              className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="text-xs font-bold text-emerald-950 dark:text-emerald-200">
                    {isAr ? `تم بناء المشروع بنجاح: ${outcome.project.name}` : `Built Successfully: ${outcome.project.name}`}
                  </span>
                </div>
                <span className="rounded-full bg-emerald-600/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                  {outcome.engineUsed === 'gemini_api'
                    ? `Gemini (${outcome.modelUsed})`
                    : isAr
                    ? 'المحرك الذكي المدمج'
                    : 'Built-In Smart Engine'}{' '}
                  · {valErrors === 0 ? (isAr ? '0 أخطاء ✓' : '0 errors ✓') : `${valErrors} errors`}
                </span>
              </div>

              {outcome.warningNote && (
                <div className="rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                  {isAr
                    ? `ملاحظة: تعذّر الاتصال بـ Gemini (${outcome.warningNote})، وتم البناء بنجاح بالمحرك الذكي المدمج.`
                    : `Note: Gemini fallback triggered (${outcome.warningNote}); compiled cleanly with Built-In Smart Engine.`}
                </div>
              )}

              {/* Highlights */}
              <ul className="space-y-1 text-[11px] text-neutral-800 dark:text-neutral-200 list-disc ps-4">
                {(isAr ? outcome.parsedHighlightsAr : outcome.parsedHighlightsEn).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>

              {/* Instant Simulation KPIs */}
              {simResult && (
                <div className="space-y-2 pt-1 border-t border-emerald-200/80 dark:border-emerald-900/60">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-2">
                      <div className="text-[10px] text-neutral-500">{isAr ? 'الإنتاج السليم' : 'Good Units'}</div>
                      <div className="text-sm font-bold text-neutral-900 dark:text-white font-mono-tabular">
                        {simResult.kpis.goodUnits.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-2">
                      <div className="text-[10px] text-neutral-500">{isAr ? 'كفاءة الخط OEE' : 'Plant OEE'}</div>
                      <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400 font-mono-tabular">
                        {(simResult.kpis.oeePct ?? 0).toFixed(1)}%
                      </div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-2">
                      <div className="text-[10px] text-neutral-500">{isAr ? 'الإنتاج / ساعة' : 'Hourly Rate'}</div>
                      <div className="text-sm font-bold text-neutral-900 dark:text-white font-mono-tabular">
                        {simResult.kpis.hourlyOutput.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-2">
                      <div className="text-[10px] text-neutral-500">{isAr ? 'نقطة الخنق' : 'Bottleneck'}</div>
                      <div className="text-[11px] font-bold text-amber-700 dark:text-amber-400 truncate">
                        {simResult.kpis.bottleneckStageName || '-'}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white/90 dark:bg-neutral-900/90 border border-indigo-200 dark:border-indigo-900/60 p-2.5 text-[11px] leading-relaxed text-neutral-800 dark:text-neutral-200">
                    <span className="font-bold text-indigo-700 dark:text-indigo-400">
                      {isAr ? 'الملخص الاستشاري الفوري: ' : 'Instant Consulting Summary: '}
                    </span>
                    {buildExecutiveConsultingVerdict(outcome.blueprint, simResult, isAr)}
                  </div>
                </div>
              )}

              {/* Quick Jump Buttons */}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openResultIn('layout', '2d')}
                  className="flex items-center gap-1.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-1.5 text-xs font-semibold transition-colors"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{isAr ? 'عرض الرسم 2D' : 'Open 2D Layout'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openResultIn('layout', '3d')}
                  className="flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 text-xs font-semibold transition-colors"
                >
                  <Box className="w-3.5 h-3.5" />
                  <span>{isAr ? 'عرض المجسم 3D' : 'Open 3D Factory'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openResultIn('decisionLab')}
                  className="flex items-center gap-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 px-3 py-1.5 text-xs font-semibold transition-colors"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{isAr ? 'افتح مختبر القرارات' : 'Open Decision Lab'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
