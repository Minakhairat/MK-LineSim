import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import {
  AiEngineMode,
  ConsultantChatMessage,
  GeminiModelInfo,
  chatWithIndustrialConsultant,
  verifyGeminiKeyAndListModels,
} from '../../engineering/aiLineArchitect';
import { validateProject } from '../../simulation/validator';

interface AiLineArchitectModalProps {
  open: boolean;
  onClose: () => void;
}

const GEMINI_KEY_STORAGE = 'mk_linesim_gemini_api_key';
const GEMINI_MODEL_STORAGE = 'mk_linesim_gemini_model';
const GEMINI_MODELS_CACHE_STORAGE = 'mk_linesim_gemini_models_cache';

const QUICK_CHIPS = [
  {
    id: 'explain_report',
    labelAr: 'اشرحلي التقرير والنتائج الحالية',
    labelEn: 'Explain current report & KPIs',
    promptAr: 'اشرحلي نتائج المحاكاة الحالية والتقارير اللي قدامي بأسلوب بسيط، وقولّي إيه أهم 3 أرقام أركز عليها؟',
    promptEn: 'Explain my current simulation results and reports in plain language — what are the top 3 numbers I should focus on?',
  },
  {
    id: 'solve_bottleneck',
    labelAr: 'إزاي أحل نقطة الخنق وأزود الإنتاج؟',
    labelEn: 'How to fix bottleneck & boost output?',
    promptAr: 'إيه سبب نقطة الخنق الحالية في الخط، وإيه أفضل خطوات هندسية عملية تزود الإنتاج بأقل تكلفة؟',
    promptEn: 'Why is the current bottleneck happening, and what are the highest-ROI engineering improvements to boost throughput?',
  },
  {
    id: 'coach_usage',
    labelAr: 'ساعدني أستخدم البرنامج صح',
    labelEn: 'Guide me on using MK LineSim',
    promptAr: 'ساعدني أستخدم MK LineSim بأفضل شكل خطوة بخطوة، وإزاي أتأكد إن أرقامه مطابقة لمصنعي الحقيقي؟',
    promptEn: 'Guide me step-by-step on getting the most out of MK LineSim and verifying accuracy against real plant data.',
  },
  {
    id: 'build_cooler_40m',
    labelAr: 'ابني سير مبرد 40م (39 مرحلة، 48 عامل)',
    labelEn: 'Build 40m Cooler Belt (39 stages, 48 ops)',
    promptAr:
      'عاوز اعمل سير لمنتج المبرد الصحراوي طوله 40 متر و عليه 39 مرحلة بعدد 48 عامل متقسمين علي جانبين السير ، و فيه مرحلة اختبار قبل نهاية خط الانتاج علي السير ب 15 متر',
    promptEn:
      'Build a 40m continuous conveyor line for Desert Air Cooler with 39 stages and 48 workers distributed on both sides of the conveyor, including a testing station 15m before the end of the line.',
  },
  {
    id: 'build_microwave',
    labelAr: 'ابني خط لحام ميكروويف (7 ماكينات + سيور 3م)',
    labelEn: 'Build Microwave Welding Line (7 Welders)',
    promptAr:
      'عندي خط لحام لكابينة ميكروويف 28 لتر، بيتكون من 1 تناية صاج، و 7 ماكينات لحام جنب بعض بينهم سير أوتوماتيك بحساس طوله 3 متر، وكل مرحلة فيها صاج جديد ماعدا ماكينة 5 و 7 تكميل لحام بدون صاج، وفي الآخر مرحلة فينش وصنفرة، والمنتج بيترص في عربيات بعجل 40 كابينة في العربية، الوردية 12 ساعة لهدف 1000 كابينة، زمن الدورة 39.5 ثانية، الأعطال بسيطة، الهالك 0.5%، وتغيير الموديل بياخد ساعة للبارات النحاس الأحمر.',
    promptEn:
      'Build a 28L microwave cabinet welding line: 1 press brake, 7 spot welders with 3m sensor conveyors between them, every stage adds sheet except 5 and 7 (finish weld only), finishing station, 40/cart dispatch, 12h shift, 1000/day, 39.5s cycle, low breakdowns, 0.5% scrap, 60m copper-bar changeover.',
  },
];

export const AiLineArchitectModal: React.FC<AiLineArchitectModalProps> = ({ open, onClose }) => {
  const language = useAppStore((s) => s.language);
  const project = useAppStore((s) => s.project);
  const validationIssues = useAppStore((s) => s.validationIssues);
  const liveSimResult = useAppStore((s) => s.project.lastSimulationResult);
  const importProjectJson = useAppStore((s) => s.importProjectJson);
  const runFullShiftSimulation = useAppStore((s) => s.runFullShiftSimulation);
  const setActiveModule = useAppStore((s) => s.setActiveModule);
  const setViewportMode = useAppStore((s) => s.setViewportMode);

  const isAr = language === 'ar';

  const [mode, setMode] = useState<AiEngineMode>('offline_smart');
  const [apiKey, setApiKey] = useState('');
  const [availableModels, setAvailableModels] = useState<GeminiModelInfo[]>([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [customModelId, setCustomModelId] = useState('');
  const [useCustomModel, setUseCustomModel] = useState(false);

  const [keyStatus, setKeyStatus] = useState<'idle' | 'verifying' | 'connected' | 'error'>('idle');
  const [keyStatusMessage, setKeyStatusMessage] = useState<string>('');
  const [settingsExpanded, setSettingsExpanded] = useState(true);

  const [messages, setMessages] = useState<ConsultantChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [lastBuiltMsgId, setLastBuiltMsgId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Load saved Gemini key & cached model list on first mount
  useEffect(() => {
    try {
      const savedKey = window.localStorage.getItem(GEMINI_KEY_STORAGE) || '';
      const savedModel = window.localStorage.getItem(GEMINI_MODEL_STORAGE) || '';
      const cachedModelsRaw = window.localStorage.getItem(GEMINI_MODELS_CACHE_STORAGE);
      if (savedKey) {
        setApiKey(savedKey);
        setMode('gemini_api');
      }
      if (cachedModelsRaw) {
        const parsed = JSON.parse(cachedModelsRaw) as GeminiModelInfo[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setAvailableModels(parsed);
          setSelectedModel(savedModel || parsed[0].id);
        }
      } else if (savedModel) {
        setSelectedModel(savedModel);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Auto-verify saved Gemini key silently when drawer opens so the green Connected badge stays accurate across reloads
  useEffect(() => {
    if (open && mode === 'gemini_api' && apiKey.trim() && keyStatus === 'idle') {
      void handleVerifyKey(apiKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, apiKey]);

  // Auto-scroll to latest message
  useEffect(() => {
    if (open) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, sending]);

  const persistSettings = (nextKey: string, nextModel: string, nextModels?: GeminiModelInfo[]) => {
    try {
      if (nextKey.trim()) window.localStorage.setItem(GEMINI_KEY_STORAGE, nextKey.trim());
      else window.localStorage.removeItem(GEMINI_KEY_STORAGE);
      if (nextModel.trim()) window.localStorage.setItem(GEMINI_MODEL_STORAGE, nextModel.trim());
      if (nextModels) {
        window.localStorage.setItem(GEMINI_MODELS_CACHE_STORAGE, JSON.stringify(nextModels));
      }
    } catch {
      // ignore
    }
  };

  const handleVerifyKey = async (overrideKey?: string) => {
    const keyToTest = (overrideKey ?? apiKey).trim();
    if (!keyToTest) {
      setKeyStatus('error');
      setKeyStatusMessage(isAr ? 'أدخل مفتاح Gemini API أولاً.' : 'Please enter your Gemini API key first.');
      return;
    }
    setKeyStatus('verifying');
    setKeyStatusMessage(isAr ? 'جاري التحقق من المفتاح وجلب أحدث الموديلات...' : 'Verifying key & loading models...');

    const res = await verifyGeminiKeyAndListModels(keyToTest);
    if (!res.ok) {
      setKeyStatus('error');
      setKeyStatusMessage(res.errorMessage || (isAr ? 'فشل التحقق من المفتاح.' : 'API key verification failed.'));
      return;
    }

    setAvailableModels(res.models);
    const keepExisting = res.models.some((m) => m.id === selectedModel);
    const nextModel = keepExisting ? selectedModel : res.recommendedModelId || res.models[0].id;
    setSelectedModel(nextModel);
    setUseCustomModel(false);
    setMode('gemini_api');
    setKeyStatus('connected');
    setKeyStatusMessage(
      isAr
        ? `تم الربط بنجاح! (${res.models.length} موديل متاح على اشتراكك)`
        : `Connected! (${res.models.length} models available on your subscription)`
    );
    persistSettings(keyToTest, nextModel, res.models);
  };

  const activeModelId = useCustomModel ? customModelId.trim() : selectedModel;

  const handleSendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? inputText).trim();
    if (!text || sending) return;

    const userMsg: ConsultantChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!overrideText) setInputText('');
    setSending(true);

    try {
      let modelToUse = activeModelId;
      let modelsForFailover = availableModels.map((m) => m.id);
      if (mode === 'gemini_api' && apiKey.trim() && (!modelToUse || modelsForFailover.length === 0)) {
        const ver = await verifyGeminiKeyAndListModels(apiKey.trim());
        if (ver.ok && ver.recommendedModelId) {
          setAvailableModels(ver.models);
          modelsForFailover = ver.models.map((m) => m.id);
          if (!modelToUse) {
            setSelectedModel(ver.recommendedModelId);
            modelToUse = ver.recommendedModelId;
          }
          setKeyStatus('connected');
          setKeyStatusMessage(
            isAr
              ? `تم الربط بنجاح! (${ver.models.length} موديل متاح على اشتراكك)`
              : `Connected! (${ver.models.length} models available on your subscription)`
          );
          persistSettings(apiKey.trim(), modelToUse, ver.models);
        }
      }

      const turn = await chatWithIndustrialConsultant({
        userMessage: text,
        history: messages,
        project,
        validationIssues,
        mode,
        apiKey: mode === 'gemini_api' ? apiKey : undefined,
        model: modelToUse,
        fallbackModels: modelsForFailover,
        isAr,
      });

      if (turn.engineUsed === 'gemini_api') {
        setKeyStatus('connected');
      }

      let builtSummary: ConsultantChatMessage['builtProjectSummary'] | undefined;
      if (turn.generated) {
        const genProj = turn.generated.project;
        const issues = validateProject(genProj);
        const errCnt = issues.filter((i) => i.severity === 'error').length;
        const ok = await importProjectJson(JSON.stringify(genProj));
        if (ok) {
          void runFullShiftSimulation();
          builtSummary = {
            projectName: genProj.name,
            stageCount: genProj.stages.length,
            workerCount: genProj.workers.length,
            validationErrors: errCnt,
            highlights: isAr ? turn.generated.parsedHighlightsAr : turn.generated.parsedHighlightsEn,
            engineLabel:
              turn.engineUsed === 'gemini_api'
                ? `Gemini (${turn.modelUsed})`
                : isAr
                ? 'المحرك الذكي المدمج'
                : 'Built-In Smart Engine',
          };
        }
      }

      const botMsgId = `a_${Date.now()}`;
      const botMsg: ConsultantChatMessage = {
        id: botMsgId,
        role: 'assistant',
        text: turn.replyText,
        timestamp: new Date().toISOString(),
        builtProjectSummary: builtSummary,
        warningNote: turn.warningNote,
      };
      setMessages((prev) => [...prev, botMsg]);
      if (builtSummary) {
        setLastBuiltMsgId(botMsgId);
        setSettingsExpanded(false);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          text: isAr
            ? `حدث خطأ غير متوقع: ${err instanceof Error ? err.message : 'تعذّر المعالجة'}`
            : `Unexpected error: ${err instanceof Error ? err.message : 'Request failed'}`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  if (!open) return null;

  return (
    <aside
      data-testid="ai-architect-modal"
      className="fixed inset-y-0 end-0 z-50 flex w-full max-w-[460px] flex-col border-s border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xl"
    >
      {/* Top Header */}
      <div className="flex items-center justify-between gap-2 bg-gradient-to-r from-indigo-600 to-violet-600 px-3.5 py-2.5 text-white shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold truncate">
              {isAr ? 'المستشار والمهندس الذكي AI' : 'AI Industrial Consultant & Architect'}
            </h2>
            <div className="flex items-center gap-1.5 text-[10px] text-indigo-100 truncate">
              <span
                data-testid="ai-connection-pill"
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  mode === 'gemini_api' && keyStatus === 'connected'
                    ? 'bg-emerald-300'
                    : mode === 'gemini_api' && keyStatus === 'error'
                    ? 'bg-red-300'
                    : 'bg-sky-200'
                }`}
              />
              <span className="truncate">
                {mode === 'gemini_api'
                  ? keyStatus === 'connected'
                    ? isAr
                      ? `متصل · ${activeModelId || 'Gemini'}`
                      : `Connected · ${activeModelId || 'Gemini'}`
                    : keyStatus === 'error'
                    ? isAr
                      ? 'المفتاح غير متصل — راجع الإعدادات'
                      : 'Key error — check settings'
                    : isAr
                    ? 'اضغط تحقق لربط مفتاح Gemini'
                    : 'Verify Gemini key to connect'
                  : isAr
                  ? 'المحرك الذكي المدمج (أوفلاين مجاني)'
                  : 'Built-In Smart Engine (Free Offline)'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsExpanded((v) => !v)}
            title={isAr ? 'إعدادات مفتاح Gemini والموديل' : 'Gemini Key & Model Settings'}
            className="flex items-center gap-1 rounded-md bg-white/15 hover:bg-white/25 px-2 py-1 text-[11px] font-medium transition-colors"
          >
            <Settings2 className="w-3.5 h-3.5" />
            {settingsExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setLastBuiltMsgId(null);
              }}
              title={isAr ? 'محادثة جديدة' : 'Clear Chat'}
              className="rounded-md p-1.5 hover:bg-white/15 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title={isAr ? 'إغلاق اللوحة' : 'Close Drawer'}
            className="rounded-md p-1.5 hover:bg-white/15 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Collapsible Connection & Dynamic Model Panel */}
      {settingsExpanded && (
        <div className="shrink-0 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 p-3 space-y-2.5">
          {/* Mode Switch */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-testid="ai-mode-offline"
              onClick={() => setMode('offline_smart')}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                mode === 'offline_smart'
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300'
              }`}
            >
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{isAr ? 'المدمج (بدون مفتاح)' : 'Built-In (No Key)'}</span>
            </button>
            <button
              type="button"
              data-testid="ai-mode-gemini"
              onClick={() => setMode('gemini_api')}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                mode === 'gemini_api'
                  ? 'border-violet-500 bg-violet-600 text-white'
                  : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{isAr ? 'Google Gemini AI' : 'Google Gemini AI'}</span>
            </button>
          </div>

          {mode === 'gemini_api' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                  {isAr ? 'مفتاح Gemini API (يُحفظ في متصفحك فقط):' : 'Gemini API Key (saved locally only):'}
                </span>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[10px] font-semibold text-violet-700 dark:text-violet-400 underline"
                >
                  {isAr ? 'مفتاح مجاني من AI Studio ↗' : 'Get AI Studio Key ↗'}
                </a>
              </div>

              <div className="flex gap-1.5">
                <input
                  type="password"
                  data-testid="ai-gemini-key-input"
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setKeyStatus('idle');
                    persistSettings(e.target.value, activeModelId);
                  }}
                  placeholder="AIzaSy..."
                  dir="ltr"
                  className="flex-1 min-w-0 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5 text-xs font-mono text-neutral-900 dark:text-neutral-100"
                />
                <button
                  type="button"
                  data-testid="ai-verify-key-btn"
                  disabled={keyStatus === 'verifying'}
                  onClick={() => void handleVerifyKey()}
                  className="flex items-center gap-1 rounded bg-violet-600 hover:bg-violet-700 disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-bold text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {keyStatus === 'verifying' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{isAr ? 'تحقق وجلب الموديلات' : 'Verify & Load Models'}</span>
                </button>
              </div>

              {/* Live Connection Status Banner */}
              {keyStatus !== 'idle' && (
                <div
                  data-testid="ai-key-status"
                  className={`flex items-start gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ${
                    keyStatus === 'connected'
                      ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                      : keyStatus === 'error'
                      ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
                      : 'border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/40 text-violet-900 dark:text-violet-200'
                  }`}
                >
                  {keyStatus === 'connected' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
                  ) : keyStatus === 'error' ? (
                    <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-600" />
                  ) : (
                    <Loader2 className="w-3.5 h-3.5 shrink-0 mt-0.5 animate-spin" />
                  )}
                  <span className="break-words">{keyStatusMessage}</span>
                </div>
              )}

              {/* Dynamic Discovered Models Dropdown + Custom Model ID */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                    {isAr ? 'الموديل المتاح على اشتراكك:' : 'Model on your subscription:'}
                  </label>
                  <label className="flex items-center gap-1 text-[10px] text-neutral-600 dark:text-neutral-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useCustomModel}
                      onChange={(e) => setUseCustomModel(e.target.checked)}
                      className="accent-violet-600"
                    />
                    <span>{isAr ? 'كتابة اسم موديل يدوي' : 'Custom model ID'}</span>
                  </label>
                </div>

                {useCustomModel ? (
                  <input
                    type="text"
                    value={customModelId}
                    onChange={(e) => {
                      setCustomModelId(e.target.value);
                      persistSettings(apiKey, e.target.value);
                    }}
                    placeholder="e.g. gemini-3.5-flash-lite / gemini-3.5-pro / helium..."
                    dir="ltr"
                    className="w-full rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5 text-xs font-mono text-neutral-900 dark:text-neutral-100"
                  />
                ) : (
                  <select
                    data-testid="ai-model-select"
                    value={selectedModel}
                    onChange={(e) => {
                      setSelectedModel(e.target.value);
                      persistSettings(apiKey, e.target.value);
                    }}
                    dir="ltr"
                    className="w-full rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5 text-xs font-mono text-neutral-900 dark:text-neutral-100"
                  >
                    {availableModels.length > 0 ? (
                      availableModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id} — {m.displayName}
                        </option>
                      ))
                    ) : (
                      <option value="">
                        {isAr
                          ? 'اضغط "تحقق وجلب الموديلات" لعرض أحدث نسخ Gemini المتاحة لمفتاحك'
                          : 'Click "Verify & Load Models" to discover latest models on your key'}
                      </option>
                    )}
                  </select>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Continuous Conversation Thread */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-neutral-50/40 dark:bg-neutral-950/30">
        {messages.length === 0 && (
          <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/25 p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-indigo-950 dark:text-indigo-200">
              <Bot className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>
                {isAr
                  ? 'أهلاً بك! أنا مستشارك الصناعي داخل MK LineSim'
                  : 'Welcome! I am your live Industrial Consultant inside MK LineSim'}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-neutral-700 dark:text-neutral-300">
              {isAr
                ? 'أقدر أساعدك في 3 حاجات داخل محادثة مستمرة معاك وانت فاتح المصنع:\n1) تبني أي خط إنتاج 2D و 3D بالوصف (زي سير 40م وعليه 39 مرحلة و48 عامل، أو خط لحام بسيور منفصلة).\n2) أشرحلك أي تقرير أو رقم مش واضح (OEE، نقطة الخنق، Monte Carlo، Factory Physics).\n3) أقترحلك تعديلات هندسية وأساعدك تستخدم البرنامج خطوة بخطوة.'
                : 'I work alongside your open workspace in a continuous conversation to:\n1) Build any 2D/3D production line from plain text (shared long belts or point-to-point machines).\n2) Explain every KPI, bottleneck, OEE, Monte Carlo, and Factory Physics chart using your live numbers.\n3) Suggest ROI-backed improvements and guide you through MK LineSim.'}
            </p>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const showLiveKpis = msg.id === lastBuiltMsgId && Boolean(liveSimResult);
          return (
            <div
              key={msg.id}
              className={`flex items-start gap-2 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
            >
              <div
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                  isUser
                    ? 'bg-indigo-600 text-white'
                    : 'bg-neutral-200 dark:bg-neutral-800 text-indigo-700 dark:text-indigo-300'
                }`}
              >
                {isUser ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
              </div>

              <div
                className={`max-w-[86%] rounded-xl px-3 py-2 text-xs leading-relaxed space-y-2 ${
                  isUser
                    ? 'bg-indigo-600 text-white'
                    : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-800 dark:text-neutral-100'
                }`}
              >
                <div className="whitespace-pre-wrap break-words">{msg.text}</div>

                {msg.warningNote && (
                  <div className="flex items-start gap-1.5 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 text-[10px] text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      {isAr
                        ? `ملاحظة Gemini: ${msg.warningNote} — تم التنفيذ بالمحرك المدمج.`
                        : `Gemini notice: ${msg.warningNote} — handled via Built-In Engine.`}
                    </span>
                  </div>
                )}

                {msg.builtProjectSummary && (
                  <div
                    data-testid="ai-build-result"
                    className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-2.5 space-y-2 text-neutral-900 dark:text-neutral-100"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200">
                        ✓ {msg.builtProjectSummary.projectName}
                      </span>
                      <span className="rounded-full bg-emerald-600/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                        {msg.builtProjectSummary.engineLabel} ·{' '}
                        {msg.builtProjectSummary.validationErrors === 0
                          ? isAr
                            ? '0 أخطاء ✓'
                            : '0 errors ✓'
                          : `${msg.builtProjectSummary.validationErrors} errors`}
                      </span>
                    </div>

                    <ul className="list-disc ps-4 space-y-0.5 text-[10px] text-neutral-700 dark:text-neutral-300">
                      {msg.builtProjectSummary.highlights.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>

                    {showLiveKpis && liveSimResult && (
                      <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-emerald-200 dark:border-emerald-900/60">
                        <div className="rounded bg-white dark:bg-neutral-900 px-2 py-1 border border-neutral-200 dark:border-neutral-800">
                          <div className="text-[9px] text-neutral-500">{isAr ? 'سليم' : 'Good'}</div>
                          <div className="text-xs font-bold font-mono-tabular">
                            {liveSimResult.kpis.goodUnits.toLocaleString()}
                          </div>
                        </div>
                        <div className="rounded bg-white dark:bg-neutral-900 px-2 py-1 border border-neutral-200 dark:border-neutral-800">
                          <div className="text-[9px] text-neutral-500">OEE</div>
                          <div className="text-xs font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                            {(liveSimResult.kpis.oeePct ?? 0).toFixed(1)}%
                          </div>
                        </div>
                        <div className="rounded bg-white dark:bg-neutral-900 px-2 py-1 border border-neutral-200 dark:border-neutral-800">
                          <div className="text-[9px] text-neutral-500">{isAr ? 'وحدة/س' : 'u/hr'}</div>
                          <div className="text-xs font-bold font-mono-tabular">
                            {liveSimResult.kpis.hourlyOutput.toFixed(1)}
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveModule('layout');
                          setViewportMode('2d');
                        }}
                        className="flex items-center gap-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white px-2 py-1 text-[10px] font-semibold"
                      >
                        <Layers className="w-3 h-3" />
                        <span>{isAr ? 'عرض 2D' : '2D View'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveModule('layout');
                          setViewportMode('3d');
                        }}
                        className="flex items-center gap-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white px-2 py-1 text-[10px] font-semibold"
                      >
                        <Box className="w-3 h-3" />
                        <span>{isAr ? 'عرض 3D' : '3D View'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveModule('decisionLab')}
                        className="flex items-center gap-1 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-100 px-2 py-1 text-[10px] font-semibold"
                      >
                        <BarChart3 className="w-3 h-3 text-indigo-600" />
                        <span>{isAr ? 'مختبر القرارات' : 'Decision Lab'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
            <span>{isAr ? 'المستشار الذكي يحلل طلبك...' : 'AI Consultant is thinking...'}</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick Action Chips + Continuous Composer */}
      <div className="shrink-0 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-2.5 space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              data-testid={`ai-chip-${chip.id}`}
              disabled={sending}
              onClick={() => void handleSendMessage(isAr ? chip.promptAr : chip.promptEn)}
              className="shrink-0 rounded-full border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-2.5 py-1 text-[10px] font-medium text-neutral-700 dark:text-neutral-200 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors cursor-pointer"
            >
              {isAr ? chip.labelAr : chip.labelEn}
            </button>
          ))}
        </div>

        <div className="flex items-end gap-1.5">
          <textarea
            data-testid="ai-prompt-input"
            rows={2}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSendMessage();
              }
            }}
            placeholder={
              isAr
                ? 'اوصف خط إنتاج لبنائه، أو اسأل عن أي تقرير أو رقم في البرنامج...'
                : 'Describe a production line to build, or ask about any report or KPI...'
            }
            className="flex-1 resize-none rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 px-2.5 py-2 text-xs leading-relaxed text-neutral-900 dark:text-neutral-100 focus:border-indigo-500 focus:bg-white dark:focus:bg-neutral-900 focus:outline-none"
          />
          <button
            type="button"
            data-testid="ai-build-button"
            disabled={sending || !inputText.trim()}
            onClick={() => void handleSendMessage()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white shadow-xs transition-colors cursor-pointer"
            title={isAr ? 'إرسال' : 'Send'}
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </aside>
  );
};
