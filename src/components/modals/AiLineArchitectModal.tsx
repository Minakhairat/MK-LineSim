import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Box,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileUp,
  Footprints,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  User,
  Wrench,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import {
  AiEngineMode,
  ConsultantChatMessage,
  GeminiModelInfo,
  chatWithIndustrialConsultant,
  summarizeHighlights,
  verifyGeminiKeyAndListModels,
} from '../../engineering/aiLineArchitect';
import {
  AiExecutorBridge,
  executeAiCommands,
} from '../../engineering/aiAgentController';
import { auditProjectAndSimulationIntegrity } from '../../engineering/aiAuditEngine';
import {
  CadUnitOption,
  encodeBlueprintImageHighRes,
  formatCadErrorMessage,
  parseBlueprintImageToProject,
  parseDxfToProject,
  parseSvgToProject,
} from '../../engineering/cadLayoutImporter';
import { parseDwgBinaryToProject } from '../../engineering/dwgRealParser';
import { parsePdfLayoutToProject } from '../../engineering/pdfLayoutImporter';
import {
  createLayoutObjectFromPhotoSpec,
  extractImageFeaturesInBrowser,
  generateCustomMachineFromPhoto,
} from '../../engineering/photoTo3dMachine';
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
    id: 'run_mc_and_optimize',
    highlight: true,
    labelAr: '⚡ شغّل Monte Carlo وطبّق اقتراحك مباشر',
    labelEn: '⚡ Run Monte Carlo & apply fix live',
    promptAr: 'شغل لي انت ال monte carlo و اعمل اقتراحك ، و خليني اشوف اللي بتعمله مباشر',
    promptEn: 'Run Monte Carlo and apply your recommendation live so I can watch every step.',
  },
  {
    id: 'reshape_u',
    highlight: true,
    labelAr: '🔄 حوّل الخط لشكل حرف U',
    labelEn: '🔄 Reshape Line to U-Shape',
    promptAr: 'عدّل الخط الحالي وخلّيه على شكل حرف U مباشر قدامي',
    promptEn: 'Reshape my current production line into a Lean U-Shape right now.',
  },
  {
    id: 'audit_model',
    labelAr: '🛡️ دقّق حسابات وفيزياء البرنامج',
    labelEn: '🛡️ Audit Model Physics & Math',
    promptAr: 'دقّق حسابات وفيزياء البرنامج وتأكد لو فيه أي رقم أو تخطيط غلط ونبّهني فوراً',
    promptEn: 'Audit all physics, OEE math, mass conservation, and layout geometry for any errors.',
  },
  {
    id: 'explain_report',
    labelAr: 'اشرحلي التقرير والنتائج الحالية',
    labelEn: 'Explain current report & KPIs',
    promptAr: 'اشرحلي نتائج المحاكاة الحالية والتقارير اللي قدامي بأسلوب بسيط، وقولّي إيه أهم 3 أرقام أركز عليها؟',
    promptEn: 'Explain my current simulation results and reports in plain language — what are the top 3 numbers I should focus on?',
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

function renderInlineMarkdown(line: string): React.ReactNode {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={i} className="font-bold text-neutral-950 dark:text-white">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={i}
          className="rounded bg-neutral-100 dark:bg-neutral-800 px-1 py-0.5 font-mono text-[11px]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function renderFormattedChatText(text: string): React.ReactNode {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-1 break-words">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;

        // Headings: #, ##, ###
        const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
        if (headingMatch) {
          return (
            <div
              key={idx}
              className="pt-1 text-xs font-bold text-indigo-800 dark:text-indigo-300"
            >
              {renderInlineMarkdown(headingMatch[1])}
            </div>
          );
        }

        // Bullets: *, -, •
        const bulletMatch = line.match(/^(?:[-*•])\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-1.5 ps-1">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
              <span className="flex-1">{renderInlineMarkdown(bulletMatch[1])}</span>
            </div>
          );
        }

        // Numbered list: 1. / 1)
        const numMatch = line.match(/^(\d+[.)])\s+(.+)$/);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-1.5 ps-0.5">
              <span className="font-bold text-indigo-600 dark:text-indigo-400 shrink-0">
                {numMatch[1]}
              </span>
              <span className="flex-1">{renderInlineMarkdown(numMatch[2])}</span>
            </div>
          );
        }

        return <p key={idx}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export const AiLineArchitectModal: React.FC<AiLineArchitectModalProps> = ({ open, onClose }) => {
  const language = useAppStore((s) => s.language);
  const project = useAppStore((s) => s.project);
  const validationIssues = useAppStore((s) => s.validationIssues);
  const liveSimResult = useAppStore((s) => s.project.lastSimulationResult);
  const setActiveModule = useAppStore((s) => s.setActiveModule);
  const setViewportMode = useAppStore((s) => s.setViewportMode);
  const setWalkMode3D = useAppStore((s) => s.setWalkMode3D);
  const undo = useAppStore((s) => s.undo);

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
  const [cadUnitOverride, setCadUnitOverride] = useState<CadUnitOption>('auto');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const cadInputRef = useRef<HTMLInputElement | null>(null);
  const machinePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const lastCadFileRef = useRef<File | null>(null);

  // Load session-only Gemini key & cached model list on first mount (Item 31: never persist API key in localStorage!)
  useEffect(() => {
    try {
      // Purge any legacy plain-text key stored in localStorage by earlier versions
      window.localStorage.removeItem(GEMINI_KEY_STORAGE);
      const savedKey = window.sessionStorage.getItem(GEMINI_KEY_STORAGE) || '';
      const savedModel = window.sessionStorage.getItem(GEMINI_MODEL_STORAGE) || '';
      const cachedModelsRaw = window.sessionStorage.getItem(GEMINI_MODELS_CACHE_STORAGE);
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

  // Auto-verify session Gemini key silently when drawer opens so the green Connected badge stays accurate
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
      // Never write the user's API key to localStorage; keep it in tab sessionStorage only!
      window.localStorage.removeItem(GEMINI_KEY_STORAGE);
      if (nextKey.trim()) window.sessionStorage.setItem(GEMINI_KEY_STORAGE, nextKey.trim());
      else window.sessionStorage.removeItem(GEMINI_KEY_STORAGE);
      if (nextModel.trim()) window.sessionStorage.setItem(GEMINI_MODEL_STORAGE, nextModel.trim());
      if (nextModels) {
        window.sessionStorage.setItem(GEMINI_MODELS_CACHE_STORAGE, JSON.stringify(nextModels));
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

  const handleCadLayoutUpload = async (file: File, unitArg?: CadUnitOption) => {
    if (!file || sending) return;
    lastCadFileRef.current = file;
    const effectiveUnit = unitArg ?? cadUnitOverride;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const isPdf = ext === 'pdf' || file.type === 'application/pdf';
    const lang: 'en' | 'ar' = isAr ? 'ar' : 'en';
    const unitTag =
      effectiveUnit !== 'auto'
        ? isAr
          ? ` (الوحدة: ${effectiveUnit})`
          : ` (unit: ${effectiveUnit})`
        : '';
    const userMsg: ConsultantChatMessage = {
      id: `u_cad_${Date.now()}`,
      role: 'user',
      text: isAr
        ? `📐 رفع مخطط هندسي: "${file.name}"${unitTag} — ارسم المصنع كامل 2D و 3D`
        : `📐 Uploaded CAD layout: "${file.name}"${unitTag} — reconstruct full 2D & 3D factory`,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);
    setSettingsExpanded(false);

    try {
      const activeKey = mode === 'gemini_api' && apiKey.trim() ? apiKey.trim() : undefined;
      let modelToUse = activeModelId;
      let modelsForFailover = availableModels.map((m) => m.id);
      if (activeKey && (!modelToUse || modelsForFailover.length === 0)) {
        const ver = await verifyGeminiKeyAndListModels(activeKey);
        if (ver.ok && ver.recommendedModelId) {
          setAvailableModels(ver.models);
          modelsForFailover = ver.models.map((m) => m.id);
          if (!modelToUse) {
            setSelectedModel(ver.recommendedModelId);
            modelToUse = ver.recommendedModelId;
          }
          setKeyStatus('connected');
          persistSettings(activeKey, modelToUse, ver.models);
        }
      }

      let summary;
      if (ext === 'dxf') {
        const text = await file.text();
        summary = parseDxfToProject(text, file.name, { unitOverride: effectiveUnit, language: lang });
      } else if (ext === 'svg') {
        const text = await file.text();
        summary = parseSvgToProject(text, file.name, { unitOverride: effectiveUnit, language: lang });
      } else if (ext === 'dwg') {
        const buf = await file.arrayBuffer();
        summary = await parseDwgBinaryToProject({
          arrayBuffer: buf,
          fileName: file.name,
          userNote: inputText.trim() || undefined,
          apiKey: activeKey,
          model: modelToUse,
          fallbackModels: modelsForFailover,
          unitOverride: effectiveUnit,
          language: lang,
        });
      } else if (isPdf) {
        const buf = await file.arrayBuffer();
        summary = await parsePdfLayoutToProject({
          arrayBuffer: buf,
          fileName: file.name,
          userNote: inputText.trim() || undefined,
          apiKey: activeKey,
          model: modelToUse,
          fallbackModels: modelsForFailover,
          language: lang,
        });
      } else {
        const hiRes = await encodeBlueprintImageHighRes(file, 2048);
        summary = await parseBlueprintImageToProject({
          fileName: file.name,
          base64Data: hiRes.base64Data,
          mimeType: hiRes.mimeType,
          userNote: inputText.trim() || undefined,
          apiKey: activeKey,
          model: modelToUse,
          fallbackModels: modelsForFailover,
          language: lang,
        });
      }

      let importedOk = await useAppStore.getState().importProjectJson(JSON.stringify(summary.project));
      if (!importedOk && summary.project.factory.blueprintUnderlay) {
        // Retry once without the raster blueprint underlay if browser storage quota was tight
        const lightProject = {
          ...summary.project,
          factory: { ...summary.project.factory, blueprintUnderlay: undefined },
        };
        importedOk = await useAppStore.getState().importProjectJson(JSON.stringify(lightProject));
      }
      if (!importedOk) {
        throw new Error(
          isAr
            ? 'تعذّر حفظ المصنع المستورد في قاعدة بيانات المتصفح (قد تكون المساحة ممتلئة). احذف مشاريع قديمة وجرّب مرة أخرى.'
            : 'Failed to save imported factory to browser storage (quota may be full). Remove old projects and retry.'
        );
      }
      setActiveModule('layout');
      setViewportMode('split');
      const preImportBlockers = validateProject(useAppStore.getState().project).filter(
        (i) => i.blocking || i.severity === 'error'
      );
      if (preImportBlockers.length === 0) {
        try {
          await useAppStore.getState().runFullShiftSimulation();
        } catch {
          // Non-fatal on pure architectural floorplans without active production routing
        }
      }

      const freshProj = useAppStore.getState().project;
      const errCnt = validateProject(freshProj).filter((i) => i.severity === 'error').length;
      const auditReport = auditProjectAndSimulationIntegrity(freshProj, freshProj.lastSimulationResult);
      if (summary.hasSevereDrop) {
        auditReport.passed = false;
        auditReport.criticalCount += 1;
        auditReport.findings.unshift({
          id: 'audit_cad_severe_drop',
          severity: 'critical',
          code: 'CAD_SEVERE_ITEM_DROP',
          titleAr: 'فقدان كبير لعناصر المخطط أثناء الاستيراد',
          titleEn: 'Severe CAD item drop during import',
          detailAr:
            (summary.warningsAr || []).join(' | ') ||
            'تم إسقاط نسبة كبيرة من عناصر الرسم — راجع وحدة القياس (m / cm / mm) وأعد الاستيراد.',
          detailEn:
            (summary.warningsEn || []).join(' | ') ||
            'A large fraction of drawn entities were dropped — verify drawing units (m / cm / mm) and re-import.',
        });
      }
      const botId = `a_cad_${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        {
          id: botId,
          role: 'assistant',
          text: (isAr ? summary.notesAr : summary.notesEn).join('\n'),
          timestamp: new Date().toISOString(),
          builtProjectSummary: {
            projectName: freshProj.name,
            stageCount: freshProj.stages.length,
            workerCount: freshProj.workers.length,
            validationErrors: errCnt,
            highlights: isAr ? summary.notesAr : summary.notesEn,
            warnings: isAr ? summary.warningsAr : summary.warningsEn,
            hasSevereDrop: summary.hasSevereDrop,
            cadUnitInfo:
              summary.format === 'dxf' || summary.format === 'dwg' || summary.format === 'svg'
                ? {
                    detectedUnit: summary.detectedUnit,
                    unitWasGuessed: Boolean(summary.unitWasGuessed),
                  }
                : undefined,
            engineLabel: summary.engineLabel || `CAD ${summary.format.toUpperCase()} Importer`,
          },
          auditReport,
        },
      ]);
      setLastBuiltMsgId(botId);
    } catch (err) {
      const errMsg = formatCadErrorMessage(err, isAr);
      setMessages((prev) => [
        ...prev,
        {
          id: `a_cad_err_${Date.now()}`,
          role: 'assistant',
          text: isAr
            ? `تعذّر قراءة ملف المخطط "${file.name}": ${errMsg}`
            : `Failed to import "${file.name}": ${errMsg}`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleMachinePhotoUpload = async (file: File) => {
    if (!file || sending) return;
    const note = inputText.trim();
    const userMsg: ConsultantChatMessage = {
      id: `u_photo_${Date.now()}`,
      role: 'user',
      text: isAr
        ? `📷 رفع صورة ماكينة: "${file.name}"${note ? ` (${note})` : ''} — حوّلها لنموذج 3D وأضفها لخط الإنتاج`
        : `📷 Uploaded machine photo: "${file.name}"${note ? ` (${note})` : ''} — convert to 3D model and place on line`,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    if (note) setInputText('');
    setSending(true);
    setSettingsExpanded(false);

    try {
      const feats = await extractImageFeaturesInBrowser(file);
      const spec = await generateCustomMachineFromPhoto({
        fileName: file.name,
        userNote: note || undefined,
        imageFeatures: feats,
        apiKey: mode === 'gemini_api' ? apiKey : undefined,
        model: activeModelId,
      });

      let placedModeAr = '';
      let placedModeEn = '';
      useAppStore.getState().commitProjectEdit((draft) => {
        const wantsReplace = /استبدل|بد[ّ]?ل|غي[ّ]?ر|replace|upgrade/i.test(note);
        const existingMatch = wantsReplace
          ? draft.layoutObjects.find(
              (o) =>
                (o.kind === 'machine' || o.kind === 'workstation') &&
                (o.category === spec.category ||
                  (note && o.name.toLowerCase().includes(note.toLowerCase().replace(/استبدل|بدل|replace/gi, '').trim())))
            )
          : undefined;

        if (existingMatch) {
          existingMatch.name = spec.machineName;
          existingMatch.category = spec.category;
          existingMatch.geometry.dimensions = { ...spec.dimensions };
          existingMatch.rendering.color = spec.customModel.primaryColor;
          existingMatch.customModel = spec.customModel;
          placedModeAr = `تم تحديث الماكينة "${existingMatch.name}" مباشرة على الخط بنموذج الصورة 3D!`;
          placedModeEn = `Upgraded "${existingMatch.name}" in-place with the Photo-to-3D model!`;
        } else {
          // Place cleanly in an open aisle spot near the production line inside factory bounds
          const machines = draft.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation');
          const lastM = machines[machines.length - 1];
          const px = lastM
            ? Math.min(draft.factory.lengthM - 2.2, lastM.geometry.position.x + 2.8)
            : draft.factory.lengthM * 0.5;
          const pz = lastM
            ? Math.max(2.2, Math.min(draft.factory.widthM - 2.2, lastM.geometry.position.z - 2.8))
            : draft.factory.widthM * 0.5;
          const newObj = createLayoutObjectFromPhotoSpec(spec, { x: Number(px.toFixed(2)), z: Number(pz.toFixed(2)) });
          draft.layoutObjects.push(newObj);
          placedModeAr = `تمت إضافة الماكينة الجديدة "${newObj.name}" في الموقع (X=${px.toFixed(1)}م, Z=${pz.toFixed(1)}م) داخل صالة المصنع!`;
          placedModeEn = `Placed custom 3D machine "${newObj.name}" at (X=${px.toFixed(1)}m, Z=${pz.toFixed(1)}m) on the factory floor!`;
        }
      });

      setActiveModule('layout');
      setViewportMode('3d');

      setMessages((prev) => [
        ...prev,
        {
          id: `a_photo_${Date.now()}`,
          role: 'assistant',
          text: `${isAr ? spec.summaryAr : spec.summaryEn}\n${isAr ? placedModeAr : placedModeEn}`,
          timestamp: new Date().toISOString(),
          executedActions: [
            {
              id: `act_photo_${Date.now()}`,
              type: 'add_object',
              status: 'done',
              labelAr: `بناء نموذج 3D من الصورة: ${spec.machineName}`,
              labelEn: `Photo-to-3D Machine: ${spec.machineName}`,
              detailAr: `${spec.dimensions.length}×${spec.dimensions.width}×${spec.dimensions.height} م (${spec.engineUsed === 'gemini_vision' ? 'Gemini Vision' : 'تحليل بصري فوري'})`,
              detailEn: `${spec.dimensions.length}×${spec.dimensions.width}×${spec.dimensions.height} m (${spec.engineUsed})`,
            },
          ],
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a_photo_err_${Date.now()}`,
          role: 'assistant',
          text: isAr
            ? `تعذّر تحويل صورة الماكينة: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`
            : `Failed to convert machine photo: ${err instanceof Error ? err.message : 'Unknown error'}`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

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

      const botMsgId = `a_${Date.now()}`;
      const botMsg: ConsultantChatMessage = {
        id: botMsgId,
        role: 'assistant',
        text: turn.replyText,
        timestamp: new Date().toISOString(),
        executedActions: [],
        warningNote: turn.warningNote,
        parameterAudit: turn.parameterAudit,
        suppressAuditPassedBadge: turn.suppressAuditPassedBadge,
      };
      setMessages((prev) => [...prev, botMsg]);

      const actionsToRun = turn.actions && turn.actions.length > 0
        ? turn.actions
        : turn.generated
        ? [
            { type: 'build_factory' as const, blueprint: turn.generated.blueprint },
            { type: 'run_simulation' as const },
          ]
        : [];

      if (actionsToRun.length > 0) {
        setSettingsExpanded(false);
        const bridge: AiExecutorBridge = {
          getProject: () => useAppStore.getState().project,
          getLanguage: () => useAppStore.getState().language,
          setActiveModule: (mod) => useAppStore.getState().setActiveModule(mod),
          setViewportMode: (vp) => useAppStore.getState().setViewportMode(vp),
          setDecisionLabTab: (tab) => useAppStore.getState().setDecisionLabTab(tab),
          setLatestMonteCarloReport: (rep) => useAppStore.getState().setLatestMonteCarloReport(rep),
          setLatestTocReport: (rep) => useAppStore.getState().setLatestTocReport(rep),
          setGuidedModeOpen: (isOpen) => useAppStore.getState().setGuidedModeOpen(isOpen),
          setSpaghettiOverlayEnabled: (enabled) => useAppStore.getState().setSpaghettiOverlayEnabled(enabled),
          setWalkMode3D: (enabled) => useAppStore.getState().setWalkMode3D(enabled),
          setLanguage: (lang) => useAppStore.getState().setLanguage(lang),
          commitProjectEdit: (updater) => useAppStore.getState().commitProjectEdit(updater),
          importProjectJson: (raw) => useAppStore.getState().importProjectJson(raw),
          runFullShiftSimulation: () => useAppStore.getState().runFullShiftSimulation(),
          addScenario: (sc) => useAppStore.getState().addScenario(sc),
          autoFixIssues: () => useAppStore.getState().autoFixIssues(),
        };

        const execRes = await executeAiCommands(actionsToRun, bridge, (liveLogs) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botMsgId ? { ...m, executedActions: liveLogs } : m))
          );
        });

        let builtSummary: ConsultantChatMessage['builtProjectSummary'] | undefined;
        if (execRes.builtProject) {
          const {
            project: builtProj,
            blueprint: builtBp,
            highlightsAr,
            highlightsEn,
            validationErrors,
          } = execRes.builtProject;
          const hl = builtBp
            ? summarizeHighlights(builtBp, builtProj)
            : {
                ar: highlightsAr || [
                  `صالة المصنع: ${builtProj.factory.lengthM}م × ${builtProj.factory.widthM}م · ${builtProj.layoutObjects.length} عنصر · ${builtProj.factory.zones.length} منطقة`,
                ],
                en: highlightsEn || [
                  `Factory hall: ${builtProj.factory.lengthM}m × ${builtProj.factory.widthM}m · ${builtProj.layoutObjects.length} objects · ${builtProj.factory.zones.length} zones`,
                ],
              };
          builtSummary = {
            projectName: builtProj.name,
            stageCount: builtProj.stages.length,
            workerCount: builtProj.workers.length,
            validationErrors,
            highlights: isAr ? hl.ar : hl.en,
            engineLabel:
              turn.engineUsed === 'gemini_api'
                ? `Gemini (${turn.modelUsed})`
                : isAr
                ? 'المحرك الذكي المدمج'
                : 'Built-In Smart Engine',
          };
          setLastBuiltMsgId(botMsgId);
        }

        setMessages((prev) =>
          prev.map((m) =>
            m.id === botMsgId
              ? {
                  ...m,
                  executedActions: execRes.logs,
                  auditReport:
                    turn.suppressAuditPassedBadge && execRes.auditReport?.passed
                      ? undefined
                      : execRes.auditReport,
                  builtProjectSummary: builtSummary,
                }
              : m
          )
        );
      } else if (!turn.replyText.includes('missing parameters') && !turn.replyText.includes('بدون افتراضات عشوائية')) {
        // On non-clarification Q&A turns, silently audit model integrity and alert user if anything is wrong
        const liveAudit = auditProjectAndSimulationIntegrity(useAppStore.getState().project);
        if (!liveAudit.passed) {
          setMessages((prev) =>
            prev.map((m) => (m.id === botMsgId ? { ...m, auditReport: liveAudit } : m))
          );
        }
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
              <p data-testid="ai-key-session-notice" className="text-[10px] text-neutral-500 dark:text-neutral-400">
                {isAr
                  ? '🔒 أمان المفتاح: يُحفظ مفتاح API لهذه الجلسة فقط (sessionStorage) ولا يُكتب أبداً في localStorage ويُمسح فور إغلاق التبويب.'
                  : '🔒 Session-only key: your API key is kept in tab sessionStorage only, never written to localStorage, and clears when the tab closes.'}
              </p>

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
                    aria-label={isAr ? 'اختيار موديل Gemini' : 'Select Gemini Model'}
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
                  ? 'أهلاً بك! أنا مستشارك الصناعي داخل MK LineSim — وبقدر أتحكم في البرنامج مباشرة!'
                  : 'Welcome! I am your live Agentic Consultant — I can operate MK LineSim directly!'}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-neutral-700 dark:text-neutral-300 whitespace-pre-line">
              {isAr
                ? 'أطلب مني أي حاجة وهنفّذها قدامك لايف:\n1) أشغّلك Monte Carlo أو TOC Optimizer وأفتحلك الرسوم البيانية وأطبّقلك التحسين مباشرة على نقطة الخنق بدون مسح خطك.\n2) أحفظلك سيناريوهات قبل وبعد وأقارنها قدامك، أو أعدّل الوردية/SMED/الأعطال، أو أصدّرلك تقرير PDF.\n3) أبني لك أي خط إنتاج 2D و 3D بالوصف، أو أشرحلك أي رقم وتقرير في المصنع.'
                : 'Ask me to operate the app live in front of you:\n1) Run Monte Carlo or TOC Optimizer, open charts, and apply safe in-place bottleneck improvements (Ctrl+Z undoable).\n2) Save & compare Before/After Scenarios, tune Shift/SMED/Breakdowns, or export Executive PDF.\n3) Build brand-new 2D/3D production lines from text, or explain every live KPI & chart.'}
            </p>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const showLiveKpis = msg.id === lastBuiltMsgId && Boolean(liveSimResult);
          const hasEdits = Boolean(
            msg.executedActions?.some(
              (a) =>
                a.status === 'done' &&
                (a.type === 'apply_stage_patch' || a.type === 'apply_global_patch')
            )
          );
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
                {isUser ? (
                  <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                ) : (
                  renderFormattedChatText(msg.text)
                )}

                {msg.executedActions && msg.executedActions.length > 0 && (
                  <div
                    data-testid="ai-executed-actions"
                    className="rounded-lg border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/60 dark:bg-indigo-950/30 p-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-indigo-900 dark:text-indigo-200">
                      <span className="flex items-center gap-1">
                        <Zap className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                        {isAr ? 'التنفيذ المباشر على البرنامج:' : 'Live App Actions:'}
                      </span>
                      {hasEdits && (
                        <button
                          type="button"
                          onClick={() => undo()}
                          className="flex items-center gap-1 rounded bg-white dark:bg-neutral-900 border border-indigo-200 dark:border-indigo-800 px-1.5 py-0.5 text-[9px] font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 cursor-pointer"
                          title="Ctrl+Z"
                        >
                          <Undo2 className="w-2.5 h-2.5" />
                          <span>{isAr ? 'تراجع (Ctrl+Z)' : 'Undo (Ctrl+Z)'}</span>
                        </button>
                      )}
                    </div>
                    <ul className="space-y-1">
                      {msg.executedActions.map((act) => (
                        <li
                          key={act.id}
                          className="flex items-start gap-1.5 text-[10px] leading-snug text-neutral-800 dark:text-neutral-200"
                        >
                          {act.status === 'done' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                          ) : act.status === 'error' ? (
                            <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                          ) : (
                            <Loader2 className="w-3.5 h-3.5 shrink-0 mt-0.5 animate-spin text-indigo-600" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold">
                              {isAr ? act.labelAr : act.labelEn}
                            </div>
                            {(isAr ? act.detailAr : act.detailEn) && (
                              <div className="text-[9.5px] text-neutral-600 dark:text-neutral-400 font-mono-tabular break-words">
                                {isAr ? act.detailAr : act.detailEn}
                              </div>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {msg.parameterAudit && msg.parameterAudit.length > 0 && (
                  <div
                    data-testid="ai-parameter-audit"
                    className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900/70 p-2 text-[10px] space-y-1"
                  >
                    <div className="font-semibold text-neutral-700 dark:text-neutral-200">
                      {isAr ? 'سجل مطابقة المدخلات المطلوبة:' : 'Requested vs Applied Parameters:'}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {msg.parameterAudit.map((pa, i) => (
                        <span
                          key={i}
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono-tabular ${
                            pa.status === 'honoured'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : pa.status === 'clamped'
                              ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                              : 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                          }`}
                        >
                          <span>{pa.param}:</span>
                          <span>
                            {pa.status === 'honoured'
                              ? `${pa.applied} ✓`
                              : `${pa.requested} → ${pa.applied} (${pa.status})`}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {msg.auditReport && !(msg.suppressAuditPassedBadge && msg.auditReport.passed) && (
                  <div
                    data-testid="ai-audit-banner"
                    className={`rounded-lg border p-2 space-y-1.5 text-[10px] ${
                      msg.auditReport.criticalCount > 0
                        ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
                        : msg.auditReport.warningCount > 0
                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                        : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-bold">
                      <span className="flex items-center gap-1">
                        {msg.auditReport.passed ? (
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-red-600 dark:text-red-400" />
                        )}
                        <span>
                          {msg.auditReport.passed
                            ? isAr
                              ? 'التدقيق الهندسي والفيزيائي سليم 100% ✓'
                              : 'Engineering & Physics Audit Passed 100% ✓'
                            : isAr
                            ? 'تنبيه من المدقق الهندسي الذكي:'
                            : 'AI Engineering Audit Alert:'}
                        </span>
                      </span>
                      {!msg.auditReport.passed && (
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() =>
                            void handleSendMessage(
                              isAr ? 'صلّح أخطاء التخطيط والتنبيهات تلقائياً' : 'Auto-fix layout and wiring issues'
                            )
                          }
                          className="flex items-center gap-1 rounded bg-white dark:bg-neutral-900 border border-current/30 px-1.5 py-0.5 text-[9px] font-semibold hover:opacity-80 cursor-pointer shrink-0"
                        >
                          <Wrench className="w-2.5 h-2.5" />
                          <span>{isAr ? 'إصلاح تلقائي' : 'Auto-Fix'}</span>
                        </button>
                      )}
                    </div>
                    {!msg.auditReport.passed && msg.auditReport.findings.length > 0 && (
                      <ul className="space-y-1 pt-0.5">
                        {msg.auditReport.findings.map((f) => (
                          <li key={f.id} className="leading-snug">
                            <span className="font-bold">
                              {f.severity === 'critical' ? '⛔ ' : '⚠️ '}
                              {isAr ? f.titleAr : f.titleEn}:
                            </span>{' '}
                            <span className="opacity-90">{isAr ? f.detailAr : f.detailEn}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {msg.warningNote && (
                  <div className="flex items-start gap-1.5 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 text-[10px] text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      {isAr
                        ? `ملاحظة Gemini: ${msg.warningNote}`
                        : `Gemini notice: ${msg.warningNote}`}
                    </span>
                  </div>
                )}

                {msg.builtProjectSummary && (() => {
                  const summary = msg.builtProjectSummary;
                  const auditCritical = msg.auditReport?.criticalCount ?? 0;
                  const auditWarnings = msg.auditReport?.warningCount ?? 0;
                  const cadWarnings = summary.warnings?.length ?? 0;
                  const totalWarnings = auditWarnings + cadWarnings;
                  const isBuildError = Boolean(
                    summary.hasSevereDrop || summary.validationErrors > 0 || auditCritical > 0
                  );
                  const isBuildWarning =
                    !isBuildError &&
                    (totalWarnings > 0 || Boolean(msg.auditReport && !msg.auditReport.passed));

                  return (
                  <div
                    data-testid="ai-build-result"
                    className={`rounded-lg border p-2.5 space-y-2 text-neutral-900 dark:text-neutral-100 ${
                      isBuildError
                        ? 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30'
                        : isBuildWarning
                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30'
                        : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span
                        className={`text-[11px] font-bold ${
                          isBuildError
                            ? 'text-red-900 dark:text-red-200'
                            : isBuildWarning
                            ? 'text-amber-900 dark:text-amber-200'
                            : 'text-emerald-900 dark:text-emerald-200'
                        }`}
                      >
                        {isBuildError || isBuildWarning ? '⚠ ' : '✓ '}
                        {summary.projectName}
                      </span>
                      <span
                        data-testid="ai-build-status-badge"
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isBuildError
                            ? 'bg-red-600/15 text-red-800 dark:text-red-300'
                            : isBuildWarning
                            ? 'bg-amber-600/15 text-amber-900 dark:text-amber-300'
                            : 'bg-emerald-600/15 text-emerald-800 dark:text-emerald-300'
                        }`}
                      >
                        {summary.engineLabel} ·{' '}
                        {summary.hasSevereDrop
                          ? isAr
                            ? 'تحقق من وحدة القياس!'
                            : 'Check scale / drops!'
                          : summary.validationErrors > 0 || auditCritical > 0
                          ? `${summary.validationErrors || auditCritical} ${isAr ? 'أخطاء' : 'errors'}`
                          : isBuildWarning
                          ? isAr
                            ? `0 أخطاء · ${Math.max(1, totalWarnings)} تنبيه ⚠`
                            : `0 errors · ${Math.max(1, totalWarnings)} warning${totalWarnings === 1 ? '' : 's'} ⚠`
                          : isAr
                          ? '0 أخطاء ✓'
                          : '0 errors ✓'}
                      </span>
                    </div>

                    <ul className="list-disc ps-4 space-y-0.5 text-[10px] text-neutral-700 dark:text-neutral-300">
                      {summary.highlights.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>

                    {msg.builtProjectSummary.warnings && msg.builtProjectSummary.warnings.length > 0 && (
                      <div
                        data-testid="ai-cad-warnings"
                        className="rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 p-1.5 text-[10px] text-amber-950 dark:text-amber-200 space-y-0.5"
                      >
                        {msg.builtProjectSummary.warnings.map((w, wi) => (
                          <div key={wi} className="flex items-start gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600" />
                            <span>{w}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.builtProjectSummary.cadUnitInfo && lastCadFileRef.current && (
                      <div
                        data-testid="ai-cad-unit-reimport"
                        className="flex flex-wrap items-center gap-1.5 rounded border border-sky-200 dark:border-sky-800 bg-white/80 dark:bg-neutral-900/70 px-2 py-1 text-[10px]"
                      >
                        <span className="font-semibold text-neutral-700 dark:text-neutral-200">
                          {isAr
                            ? `وحدة الرسم (${msg.builtProjectSummary.cadUnitInfo.detectedUnit}):`
                            : `Drawing unit (${msg.builtProjectSummary.cadUnitInfo.detectedUnit}):`}
                        </span>
                        {(['m', 'cm', 'mm', 'ft'] as const).map((u) => (
                          <button
                            key={u}
                            type="button"
                            disabled={sending}
                            onClick={() => {
                              setCadUnitOverride(u);
                              if (lastCadFileRef.current) {
                                void handleCadLayoutUpload(lastCadFileRef.current, u);
                              }
                            }}
                            className={`rounded border px-1.5 py-0.5 font-mono-tabular font-semibold transition-colors cursor-pointer ${
                              msg.builtProjectSummary?.cadUnitInfo?.detectedUnit === u
                                ? 'border-sky-600 bg-sky-600 text-white'
                                : 'border-neutral-300 dark:border-neutral-700 hover:border-sky-500 text-neutral-700 dark:text-neutral-200'
                            }`}
                          >
                            {u}
                          </button>
                        ))}
                      </div>
                    )}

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
                        onClick={() => {
                          setActiveModule('layout');
                          setViewportMode('3d');
                          setWalkMode3D(true);
                        }}
                        className="flex items-center gap-1 rounded bg-amber-600 hover:bg-amber-700 text-white px-2 py-1 text-[10px] font-semibold"
                      >
                        <Footprints className="w-3 h-3" />
                        <span>{isAr ? 'تجوّل داخل المصنع' : 'Walk Inside 3D'}</span>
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
                  );
                })()}
              </div>
            </div>
          );
        })}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
            <span>{isAr ? 'المستشار الذكي ينفّذ طلبك الآن...' : 'AI Consultant is executing live...'}</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick Action Chips + CAD/Photo Upload Bar + Continuous Composer */}
      <div className="shrink-0 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-2.5 space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              data-testid={`ai-chip-${chip.id}`}
              disabled={sending}
              onClick={() => void handleSendMessage(isAr ? chip.promptAr : chip.promptEn)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                chip.highlight
                  ? 'border-violet-400 dark:border-violet-600 bg-violet-50 dark:bg-violet-950/50 text-violet-800 dark:text-violet-200 hover:bg-violet-100 dark:hover:bg-violet-900/60'
                  : 'border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300'
              }`}
            >
              {isAr ? chip.labelAr : chip.labelEn}
            </button>
          ))}
        </div>

        {/* CAD Layout Importer (DXF/DWG/SVG/Blueprint) + Unit Selector + Photo-to-3D Machine Uploader */}
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={cadInputRef}
            data-testid="ai-upload-cad-input"
            type="file"
            accept=".dxf,.dwg,.pdf,.svg,application/pdf,image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleCadLayoutUpload(f);
            }}
          />
          <select
            data-testid="ai-cad-unit-select"
            aria-label={isAr ? 'وحدة قياس ملف CAD' : 'CAD drawing units'}
            value={cadUnitOverride}
            onChange={(e) => setCadUnitOverride(e.target.value as CadUnitOption)}
            title={isAr ? 'وحدة قياس ملف CAD (تلقائي أو اختيار يدوي)' : 'CAD drawing units (Auto or manual override)'}
            className="rounded-md border border-sky-300 dark:border-sky-700 bg-white dark:bg-neutral-900 px-1.5 py-1.5 text-[10px] font-mono-tabular font-semibold text-sky-900 dark:text-sky-200 shrink-0"
          >
            <option value="auto">{isAr ? 'الوحدة: تلقائي' : 'Units: Auto'}</option>
            <option value="m">{isAr ? 'متر (m)' : 'Meters (m)'}</option>
            <option value="cm">{isAr ? 'سم (cm)' : 'Centimeters (cm)'}</option>
            <option value="mm">{isAr ? 'مم (mm)' : 'Millimeters (mm)'}</option>
            <option value="ft">{isAr ? 'قدم (ft)' : 'Feet (ft)'}</option>
            <option value="in">{isAr ? 'بوصة (in)' : 'Inches (in)'}</option>
          </select>
          <button
            type="button"
            data-testid="ai-upload-cad-btn"
            disabled={sending}
            onClick={() => cadInputRef.current?.click()}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-md border border-sky-400/70 dark:border-sky-600/70 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 px-2 py-1.5 text-[10px] font-semibold text-sky-800 dark:text-sky-200 transition-colors cursor-pointer"
            title={
              isAr
                ? 'ارفع مخطط AutoCAD (DWG / DXF / PDF / SVG) أو صورة مخطط مصنع'
                : 'Upload CAD layout (DWG / DXF / PDF / SVG) or blueprint image'
            }
          >
            <FileUp className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{isAr ? 'رفع مخطط (DWG/DXF/PDF)' : 'Upload CAD / PDF'}</span>
          </button>

          <input
            ref={machinePhotoInputRef}
            data-testid="ai-upload-machine-photo-input"
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleMachinePhotoUpload(f);
            }}
          />
          <button
            type="button"
            data-testid="ai-upload-machine-photo-btn"
            disabled={sending}
            onClick={() => machinePhotoInputRef.current?.click()}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-md border border-amber-400/70 dark:border-amber-600/70 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 px-2 py-1.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200 transition-colors cursor-pointer"
            title={isAr ? 'صوّر أو ارفع صورة ماكينة لتحويلها لنموذج 3D على الخط' : 'Upload/snap a real machine photo to generate a 3D model on the line'}
          >
            <Camera className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{isAr ? 'صورة ماكينة ← نموذج 3D' : 'Machine Photo → 3D'}</span>
          </button>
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
                ? 'اطلب مني أشغّل Monte Carlo، أطبّق تحسين مباشر، أبني خط جديد، أو أشرحلك أي تقرير...'
                : 'Ask me to run Monte Carlo, apply live improvements, build a new line, or explain any KPI...'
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
