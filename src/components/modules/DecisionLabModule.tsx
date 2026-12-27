import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Chart,
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  ScatterController,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  DollarSign,
  FileDown,
  Footprints,
  Gauge,
  Maximize2,
  Minimize2,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  TrendingUp,
  Truck,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { getT } from '../../i18n/translations';
import { formatDuration } from '../../utils/units';
import {
  ArrivalDistribution,
  FactoryEconomicsConfig,
  PlantCalibrationRecord,
  ProcessingTimeDistribution,
} from '../../types/project';
import { computeFactoryPhysicsAnalysis } from '../../engineering/factoryPhysicsEngine';
import {
  computeYamazumiBalance,
  runTocOptimizationStudy,
  TocOptimizationReport,
} from '../../engineering/lineBalancingEngine';
import {
  MonteCarloReport,
  runMonteCarloReplicationsAsync,
} from '../../engineering/monteCarloEngine';
import {
  compareInvestmentScenario,
  computeShiftEconomics,
  formatCurrency,
  resolveFactoryEconomics,
} from '../../engineering/economicsEngine';
import {
  computeFleetLogisticsAnalysis,
  FleetLogisticsConfig,
  resolveDefaultFleetConfig,
} from '../../engineering/fleetLogisticsEngine';
import {
  createExamplePlantCalibrationLog,
  parsePlantCalibrationCsv,
  PlantCalibrationReport,
  runPlantCalibrationAudit,
} from '../../engineering/calibrationEngine';
import {
  computeSpaghettiMilkRunAnalysis,
  isDefaultMaterialConsumingStage,
  MilkRunDeliveryMode,
  SpaghettiRoutingMetric,
} from '../../engineering/spaghettiMilkRunEngine';
import { exportExecutiveDecisionPdf } from '../../utils/reportExporter';
import { computeStageCapacityProfile } from '../../engineering/capacityEngine';
import { ResourceCalendarEngine } from '../../simulation/resourceCalendar';

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  ScatterController,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler
);

type DecisionTab = 'monteCarlo' | 'yamazumi' | 'physics' | 'economics' | 'fleet' | 'spaghetti' | 'calibration';

function computeAchievableSlaDefault(proj: ReturnType<typeof useAppStore.getState>['project']): number {
  const planned =
    proj.simulationConfig.maxPlannedUnits > 0
      ? proj.simulationConfig.maxPlannedUnits
      : proj.products.reduce((s, p) => s + (p.targetQuantity || 0), 0) || 400;
  if (!proj.stages.length || !(proj.simulationConfig.durationSec > 0)) return planned;
  const cal = new ResourceCalendarEngine(proj.simulationConfig, proj.simulationConfig.durationSec);
  const schedSec = Math.max(0, cal.getPlantCalendarMetrics(proj.layoutObjects, proj.simulationConfig.durationSec).scheduledProductionTimeSec);
  if (schedSec <= 0) return planned;
  let minUph = Infinity;
  for (const st of proj.stages) {
    const prof = computeStageCapacityProfile(st, proj.layoutObjects);
    if (prof.theoreticalCapacityPerHour > 0 && prof.theoreticalCapacityPerHour < minUph) {
      minUph = prof.theoreticalCapacityPerHour;
    }
  }
  const theoUnits = Number.isFinite(minUph) ? Math.floor(minUph * (schedSec / 3600)) : planned;
  const arrivalUnits =
    proj.simulationConfig.arrivalIntervalSec > 0
      ? Math.floor(schedSec / proj.simulationConfig.arrivalIntervalSec)
      : planned;
  const achievable = Math.max(1, Math.min(planned, theoUnits, arrivalUnits || theoUnits));
  return achievable;
}

export const DecisionLabModule: React.FC = () => {
  const project = useAppStore((s) => s.project);
  const simSnapshot = useAppStore((s) => s.simSnapshot);
  const runFullShiftSimulation = useAppStore((s) => s.runFullShiftSimulation);
  const simWorkerBusy = useAppStore((s) => s.simWorkerBusy);
  const commitProjectEdit = useAppStore((s) => s.commitProjectEdit);
  const setToast = useAppStore((s) => s.setToast);
  const setActiveModule = useAppStore((s) => s.setActiveModule);
  const setViewportMode = useAppStore((s) => s.setViewportMode);
  const setSpaghettiOverlayEnabled = useAppStore((s) => s.setSpaghettiOverlayEnabled);
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const isFullscreen = useAppStore((s) => s.isFullscreen);
  const toggleFullscreen = useAppStore((s) => s.toggleFullscreen);

  const t = getT(language);
  const isAr = language === 'ar';
  const result = simSnapshot.result || project.lastSimulationResult;

  const activeTab = useAppStore((s) => s.decisionLabTab);
  const setActiveTab = useAppStore((s) => s.setDecisionLabTab);

  // Monte Carlo state (Item 9: default SLA target to achievable demand <= theoretical capacity)
  const [mcReplications, setMcReplications] = useState(20);
  const [mcSlaTarget, setMcSlaTarget] = useState(() => computeAchievableSlaDefault(project));
  const [mcBreakdowns, setMcBreakdowns] = useState(true);
  const [mcProcessDist, setMcProcessDist] = useState<ProcessingTimeDistribution>(
    project.simulationConfig.processingTimeDistribution || 'lognormal'
  );
  const [mcProcessCvPct, setMcProcessCvPct] = useState(
    Math.round((project.simulationConfig.processingTimeCv ?? 0.12) * 100)
  );
  const [mcArrivalDist, setMcArrivalDist] = useState<ArrivalDistribution>(
    project.simulationConfig.arrivalDistribution || 'fixed'
  );
  const [mcRunning, setMcRunning] = useState(false);
  const [mcProgress, setMcProgress] = useState({ done: 0, total: 0 });
  const mcReport = useAppStore((s) => s.latestMonteCarloReport);
  const setMcReport = useAppStore((s) => s.setLatestMonteCarloReport);
  const mcCancelRef = useRef(false);

  // TOC Optimization & Buffer Sweep state
  const [tocRunning, setTocRunning] = useState(false);
  const tocReport = useAppStore((s) => s.latestTocReport);
  const setTocReport = useAppStore((s) => s.setLatestTocReport);

  // CAPEX per scenario for ROI calculator
  const [scenarioCapexMap, setScenarioCapexMap] = useState<Record<string, number>>({});

  // Fleet & Intralogistics state
  const [fleetOverrides, setFleetOverrides] = useState<Partial<FleetLogisticsConfig>>({});

  // Spaghetti Diagram & Milk-Man Logistics state
  const [spaghettiMode, setSpaghettiMode] = useState<MilkRunDeliveryMode>('milk_run_loop');
  const [spaghettiRouting, setSpaghettiRouting] = useState<SpaghettiRoutingMetric>('manhattan');
  const [spaghettiUnitsPerTrip, setSpaghettiUnitsPerTrip] = useState(20);
  const [spaghettiStepLengthM, setSpaghettiStepLengthM] = useState(0.72);
  const [spaghettiWalkSpeedMps, setSpaghettiWalkSpeedMps] = useState(1.2);
  const [spaghettiHandlingSec, setSpaghettiHandlingSec] = useState(12);
  const [spaghettiShowProductFlow, setSpaghettiShowProductFlow] = useState(true);
  const [spaghettiStageOverrides, setSpaghettiStageOverrides] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSpaghettiStageOverrides({});
  }, [project.id]);

  // Plant Calibration & Empirical V&V state
  const [calCsvText, setCalCsvText] = useState('');
  const [calReplications, setCalReplications] = useState(12);
  const [calRunning, setCalRunning] = useState(false);
  const [calReport, setCalReport] = useState<PlantCalibrationReport | null>(null);

  // Chart refs
  const mcChartRef = useRef<HTMLCanvasElement | null>(null);
  const yamazumiChartRef = useRef<HTMLCanvasElement | null>(null);
  const bufferChartRef = useRef<HTMLCanvasElement | null>(null);
  const physicsChartRef = useRef<HTMLCanvasElement | null>(null);
  const lossesChartRef = useRef<HTMLCanvasElement | null>(null);
  const unitCostChartRef = useRef<HTMLCanvasElement | null>(null);

  const economicsCfg = useMemo(() => resolveFactoryEconomics(project), [project]);

  const physicsReport = useMemo(
    () => (result ? computeFactoryPhysicsAnalysis(project, result) : null),
    [project, result]
  );

  const yamazumiReport = useMemo(
    () => computeYamazumiBalance(project, result),
    [project, result]
  );

  const baselineEconomics = useMemo(
    () => (result ? computeShiftEconomics(project, result, economicsCfg) : null),
    [project, result, economicsCfg]
  );

  const defaultFleetCfg = useMemo(() => resolveDefaultFleetConfig(project), [project]);
  const fleetReport = useMemo(
    () => (result ? computeFleetLogisticsAnalysis(project, result, fleetOverrides) : null),
    [project, result, fleetOverrides]
  );

  const spaghettiIncludedStageIds = useMemo(() => {
    return project.stages
      .filter((st) => {
        if (spaghettiStageOverrides[st.id] !== undefined) {
          return spaghettiStageOverrides[st.id];
        }
        return isDefaultMaterialConsumingStage(st.name, st.batchMode).consumes;
      })
      .map((st) => st.id);
  }, [project.stages, spaghettiStageOverrides]);

  const spaghettiReport = useMemo(
    () =>
      computeSpaghettiMilkRunAnalysis(project, result, {
        mode: spaghettiMode,
        routing: spaghettiRouting,
        unitsPerTrip: spaghettiUnitsPerTrip,
        stepLengthM: spaghettiStepLengthM,
        walkingSpeedMps: spaghettiWalkSpeedMps,
        handlingTimePerStopSec: spaghettiHandlingSec,
        includedStageIds: spaghettiIncludedStageIds,
      }),
    [
      project,
      result,
      spaghettiMode,
      spaghettiRouting,
      spaghettiUnitsPerTrip,
      spaghettiStepLengthM,
      spaghettiWalkSpeedMps,
      spaghettiHandlingSec,
      spaghettiIncludedStageIds,
    ]
  );

  const calibrationRecords: PlantCalibrationRecord[] = project.calibrationHistory || [];

  const setCalibrationRecords = (records: PlantCalibrationRecord[]) => {
    commitProjectEdit((draft) => {
      draft.calibrationHistory = records;
    });
  };

  const handleLoadDemoPlantLog = () => {
    if (!result) {
      setToast(
        isAr ? 'شغّل المحاكاة الكاملة أولاً لتوليد سجل معايرة تجريبي.' : 'Run a full shift simulation first to load a sample plant log.',
        'error'
      );
      return;
    }
    const demo = createExamplePlantCalibrationLog(result);
    setCalibrationRecords(demo);
    setCalCsvText(
      [
        'Shift,GoodUnits,ScrapUnits,DowntimeMin,OeePct,LeadTimeMin',
        ...demo.map(
          (r) =>
            `${r.shiftLabel},${r.actualGoodUnits},${r.actualScrapUnits ?? ''},,${r.actualOeePct ?? ''},${r.actualLeadTimeMin ?? ''}`
        ),
      ].join('\n')
    );
    setToast(
      isAr ? 'تم تحميل سجل تجريبي لـ 7 ورديات (استبدله ببيانات مصنعك الحقيقية للمعايرة المعتمدة).' : 'Loaded 7-shift demo log (replace with your real MES/plant shift logs for true certification).',
      'info'
    );
  };

  const handleParseCalibrationCsv = () => {
    const parsed = parsePlantCalibrationCsv(calCsvText);
    if (parsed.length === 0) {
      setToast(
        isAr ? 'لم يتم العثور على صفوف صالحة. استخدم الصيغة: اسم_الوردية,الإنتاج_السليم,الهالك,أعطال_دقيقة,OEE,زمن_التسليم' : 'No valid rows found. Use format: Shift,GoodUnits[,Scrap,DowntimeMin,OeePct,LeadTimeMin]',
        'error'
      );
      return;
    }
    setCalibrationRecords(parsed);
    setToast(
      isAr ? `تم استيراد ${parsed.length} وردية حقيقية للمعايرة.` : `Imported ${parsed.length} real plant shifts for calibration.`,
      'success'
    );
  };

  const handleRunCalibration = () => {
    const records = calibrationRecords.length > 0 ? calibrationRecords : parsePlantCalibrationCsv(calCsvText);
    if (records.length === 0) {
      setToast(
        isAr ? 'أدخل بيانات ورديات مصنع حقيقي أولاً (أو اضغط تحميل سجل تجريبي).' : 'Enter or import real plant shift records first (or load the demo log).',
        'error'
      );
      return;
    }
    if (calibrationRecords.length === 0) {
      setCalibrationRecords(records);
    }
    setCalRunning(true);
    setTimeout(() => {
      try {
        const rep = runPlantCalibrationAudit(project, records, calReplications);
        setCalReport(rep);
        setToast(
          isAr
            ? `اكتملت المعايرة الإحصائية: انحياز ${rep.throughputAudit.biasPct.toFixed(1)}% · MAPE ${rep.throughputAudit.mapePct.toFixed(1)}%`
            : `Calibration audit complete: Bias ${rep.throughputAudit.biasPct.toFixed(1)}% · MAPE ${rep.throughputAudit.mapePct.toFixed(1)}%`,
          rep.verdict === 'certified_decision_grade' ? 'success' : 'info'
        );
      } catch (err) {
        setToast(err instanceof Error ? err.message : 'Calibration failed', 'error');
      } finally {
        setCalRunning(false);
      }
    }, 30);
  };

  const updateEconomics = (partial: Partial<FactoryEconomicsConfig>) => {
    commitProjectEdit((draft) => {
      draft.economics = { ...resolveFactoryEconomics(draft), ...partial };
    });
  };

  const handleRunMonteCarlo = async () => {
    mcCancelRef.current = false;
    setMcRunning(true);
    setMcProgress({ done: 0, total: mcReplications });
    try {
      const report = await runMonteCarloReplicationsAsync(project, {
        replications: mcReplications,
        slaTargetUnits: mcSlaTarget,
        overrideEnableBreakdowns: mcBreakdowns,
        overrideProcessDist: mcProcessDist,
        overrideProcessCv: Math.max(0, mcProcessCvPct / 100),
        overrideArrivalDist: mcArrivalDist,
        overrideArrivalCv: mcArrivalDist === 'normal' ? 0.15 : 0,
        onProgress: (done, total) => setMcProgress({ done, total }),
        shouldCancel: () => mcCancelRef.current,
      });
      setMcReport(report);
      setToast(
        isAr
          ? `اكتملت دراسة مونت كارلو (${report.replications} محاكاة): المتوسط ${report.goodUnits.mean.toFixed(1)} وحدة (احتمال تحقق الهدف ${report.slaAttainmentProbabilityPct.toFixed(0)}%)`
          : `Monte Carlo complete (${report.replications} runs): Mean ${report.goodUnits.mean.toFixed(1)} units (SLA attainment ${report.slaAttainmentProbabilityPct.toFixed(0)}%)`,
        'success'
      );
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Monte Carlo failed', 'error');
    } finally {
      setMcRunning(false);
    }
  };

  const handleRunTocStudy = () => {
    setTocRunning(true);
    // Defer to next frame so spinner paints cleanly before synchronous DES sweep
    setTimeout(() => {
      try {
        const rep = runTocOptimizationStudy(project, result || undefined);
        setTocReport(rep);
        const best = rep.interventions[0];
        setToast(
          isAr
            ? `اكتملت دراسة تحسين الاختناق TOC: أفضل تدخل يرفع الإنتاج بـ ${best ? (best.deltaGoodUnits >= 0 ? '+' : '') + best.deltaGoodUnits : 0} وحدة/وردية`
            : `TOC Optimization complete: top lever yields ${best ? (best.deltaGoodUnits >= 0 ? '+' : '') + best.deltaGoodUnits : 0} good units/shift`,
          'success'
        );
      } catch (err) {
        setToast(err instanceof Error ? err.message : 'Optimization study failed', 'error');
      } finally {
        setTocRunning(false);
      }
    }, 30);
  };

  const handleExportExecutivePdf = () => {
    if (!result) {
      setToast(
        isAr ? 'شغّل المحاكاة الكاملة أولاً لإصدار تقرير القرار التنفيذي.' : 'Run a full shift simulation first to export the Executive Decision PDF.',
        'error'
      );
      return;
    }
    exportExecutiveDecisionPdf(project, result, {
      orientation: 'landscape',
      paperSize: 'a4',
      isAr,
      monteCarlo: mcReport || undefined,
      tocReport: tocReport || undefined,
      fleetReport: fleetReport || undefined,
      calibrationReport: calReport || undefined,
    });
    setToast(
      isAr ? 'تم تصدير تقرير القرار الهندسي والتنفيذي PDF' : 'Exported Executive Consulting Decision PDF',
      'success'
    );
  };

  // Render charts per active tab
  useEffect(() => {
    const textColor = theme === 'dark' ? '#CBD5E1' : '#334155';
    const gridColor = theme === 'dark' ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)';
    const charts: Chart[] = [];

    if (activeTab === 'monteCarlo' && mcReport && mcChartRef.current) {
      const labels = mcReport.samples.map((s) => `#${s.replicationIndex}`);
      charts.push(
        new Chart(mcChartRef.current, {
          type: 'bar',
          data: {
            labels,
            datasets: [
              {
                type: 'bar',
                label: isAr ? 'الوحدات السليمة (لكل محاكاة)' : 'Good Units (Per Replication)',
                data: mcReport.samples.map((s) => s.goodUnits),
                backgroundColor: mcReport.samples.map((s) =>
                  s.goodUnits >= mcReport.slaTargetUnits ? 'rgba(22, 163, 74, 0.78)' : 'rgba(220, 38, 38, 0.75)'
                ),
              },
              {
                type: 'line',
                label: isAr ? `المتوسط (${mcReport.goodUnits.mean.toFixed(1)})` : `Mean (${mcReport.goodUnits.mean.toFixed(1)})`,
                data: labels.map(() => mcReport.goodUnits.mean),
                borderColor: '#0284C7',
                borderWidth: 2,
                pointRadius: 0,
              },
              {
                type: 'line',
                label: isAr ? `حد المخاطرة P10 (${mcReport.goodUnits.p10.toFixed(1)})` : `P10 Risk Floor (${mcReport.goodUnits.p10.toFixed(1)})`,
                data: labels.map(() => mcReport.goodUnits.p10),
                borderColor: '#D97706',
                borderDash: [5, 5],
                borderWidth: 2,
                pointRadius: 0,
              },
              {
                type: 'line',
                label: isAr ? `الهدف SLA (${mcReport.slaTargetUnits})` : `SLA Target (${mcReport.slaTargetUnits})`,
                data: labels.map(() => mcReport.slaTargetUnits),
                borderColor: '#DC2626',
                borderDash: [3, 3],
                borderWidth: 2,
                pointRadius: 0,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: textColor, boxWidth: 12 } } },
            scales: {
              x: { ticks: { color: textColor }, grid: { color: gridColor } },
              y: { ticks: { color: textColor }, grid: { color: gridColor } },
            },
          },
        })
      );
    }

    if (activeTab === 'yamazumi' && yamazumiChartRef.current && yamazumiReport.bars.length > 0) {
      const labels = yamazumiReport.bars.map((b) => b.stageName);
      charts.push(
        new Chart(yamazumiChartRef.current, {
          type: 'bar',
          data: {
            labels,
            datasets: [
              {
                type: 'bar',
                label: isAr ? 'التشغيل الفعلي (ث)' : 'Processing (s/unit)',
                data: yamazumiReport.bars.map((b) => Number(b.processingPerUnitSec.toFixed(2))),
                backgroundColor: yamazumiReport.bars.map((b) => (b.isBottleneck ? '#DC2626' : '#0F766E')),
                stack: 'yamazumi',
              },
              {
                type: 'bar',
                label: isAr ? 'التحميل والتفريغ (ث)' : 'Load/Unload (s/unit)',
                data: yamazumiReport.bars.map((b) => Number(b.loadUnloadPerUnitSec.toFixed(2))),
                backgroundColor: '#0284C7',
                stack: 'yamazumi',
              },
              {
                type: 'bar',
                label: isAr ? 'فاقد التجهيز/التنقل (ث)' : 'Setup & Walk Penalty (s/unit)',
                data: yamazumiReport.bars.map((b) =>
                  Number((b.amortizedSetupPerUnitSec + b.measuredWaitPenaltySec).toFixed(2))
                ),
                backgroundColor: '#D97706',
                stack: 'yamazumi',
              },
              ...(yamazumiReport.taktTimeSec > 0
                ? [
                    {
                      type: 'line' as const,
                      label: isAr
                        ? `زمن التاكت Takt (${yamazumiReport.taktTimeSec.toFixed(1)}ث)`
                        : `Takt Time (${yamazumiReport.taktTimeSec.toFixed(1)}s)`,
                      data: labels.map(() => Number(yamazumiReport.taktTimeSec.toFixed(2))),
                      borderColor: '#DC2626',
                      borderDash: [6, 4],
                      borderWidth: 2,
                      pointRadius: 0,
                    },
                  ]
                : []),
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: textColor, boxWidth: 12 } } },
            scales: {
              x: { stacked: true, ticks: { color: textColor }, grid: { color: gridColor } },
              y: { stacked: true, ticks: { color: textColor }, grid: { color: gridColor } },
            },
          },
        })
      );
    }

    if (activeTab === 'yamazumi' && tocReport && bufferChartRef.current) {
      charts.push(
        new Chart(bufferChartRef.current, {
          type: 'line',
          data: {
            labels: tocReport.bufferSensitivity.map((p) => `B=${p.bufferCapacity}`),
            datasets: [
              {
                label: isAr ? 'الوحدات السليمة / وردية' : 'Good Units / Shift',
                data: tocReport.bufferSensitivity.map((p) => p.goodUnits),
                borderColor: '#16A34A',
                backgroundColor: 'rgba(22, 163, 74, 0.14)',
                fill: true,
                tension: 0.25,
                yAxisID: 'y',
              },
              {
                label: isAr ? 'متوسط زمن التسليم (ث)' : 'Avg Lead Time (s)',
                data: tocReport.bufferSensitivity.map((p) => Number(p.avgLeadTimeSec.toFixed(1))),
                borderColor: '#D97706',
                borderDash: [4, 4],
                tension: 0.25,
                yAxisID: 'y1',
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: textColor, boxWidth: 12 } } },
            scales: {
              x: { ticks: { color: textColor }, grid: { color: gridColor } },
              y: { position: 'left', ticks: { color: textColor }, grid: { color: gridColor } },
              y1: { position: 'right', ticks: { color: '#D97706' }, grid: { drawOnChartArea: false } },
            },
          },
        })
      );
    }

    if (activeTab === 'physics' && physicsReport && physicsChartRef.current) {
      charts.push(
        new Chart(physicsChartRef.current, {
          type: 'scatter',
          data: {
            datasets: [
              {
                label: isAr ? 'أفضل حالة (Best Case)' : 'Best Case Envelope',
                data: physicsReport.curves.map((c) => ({ x: c.wip, y: c.bestCaseThroughputPerHr })),
                borderColor: '#16A34A',
                showLine: true,
                pointRadius: 0,
                borderWidth: 2,
              },
              {
                label: isAr ? 'أسوأ حالة عملية (PWC)' : 'Practical Worst Case (PWC)',
                data: physicsReport.curves.map((c) => ({ x: c.wip, y: c.pwcThroughputPerHr })),
                borderColor: '#0284C7',
                borderDash: [5, 4],
                showLine: true,
                pointRadius: 0,
                borderWidth: 2,
              },
              {
                label: isAr ? 'نقطة تشغيل المصنع الفعلية' : 'Actual Plant Operating Point',
                data: [{ x: Number(physicsReport.actualAvgWip.toFixed(2)), y: Number(physicsReport.actualTotalThroughputPerHr.toFixed(2)) }],
                backgroundColor: '#DC2626',
                borderColor: '#ffffff',
                borderWidth: 2,
                pointRadius: 7,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: textColor, boxWidth: 12 } } },
            scales: {
              x: {
                title: { display: true, text: isAr ? 'متوسط WIP (وحدة)' : 'Work-In-Process (WIP units)', color: textColor },
                ticks: { color: textColor },
                grid: { color: gridColor },
              },
              y: {
                title: { display: true, text: isAr ? 'الإنتاجية (وحدة/ساعة)' : 'Throughput (units/hr)', color: textColor },
                ticks: { color: textColor },
                grid: { color: gridColor },
              },
            },
          },
        })
      );
    }

    if (activeTab === 'physics' && physicsReport && lossesChartRef.current) {
      const p = physicsReport.sixBigLosses.percentages;
      charts.push(
        new Chart(lossesChartRef.current, {
          type: 'bar',
          data: {
            labels: [
              isAr ? 'زمن منتج فعلي (OEE)' : 'Fully Productive (OEE)',
              isAr ? 'أعطال المعدات' : 'Equipment Failures',
              isAr ? 'التجهيز والتغيير' : 'Setup & Changeover',
              isAr ? 'حجب/نقص تغذية/خمول' : 'Idling / Block / Starve',
              isAr ? 'فاقد السرعة والدورة' : 'Speed / Cycle Loss',
              isAr ? 'فاقد الهالك والجودة' : 'Scrap / Defect Loss',
            ],
            datasets: [
              {
                label: isAr ? '% من الزمن المجدول' : '% of Scheduled Time',
                data: [
                  Number(p.fullyProductivePct.toFixed(1)),
                  Number(p.equipmentFailurePct.toFixed(1)),
                  Number(p.setupChangeoverPct.toFixed(1)),
                  Number(p.idlingBlockingStarvationPct.toFixed(1)),
                  Number(p.speedCycleLossPct.toFixed(1)),
                  Number(p.scrapDefectLossPct.toFixed(1)),
                ],
                backgroundColor: ['#16A34A', '#DC2626', '#0284C7', '#D97706', '#9333EA', '#E11D48'],
              },
            ],
          },
          options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { max: 100, ticks: { color: textColor }, grid: { color: gridColor } },
              y: { ticks: { color: textColor }, grid: { color: gridColor } },
            },
          },
        })
      );
    }

    if (activeTab === 'economics' && baselineEconomics && unitCostChartRef.current) {
      charts.push(
        new Chart(unitCostChartRef.current, {
          type: 'bar',
          data: {
            labels: [
              isAr ? 'خامات' : 'Material',
              isAr ? 'عمالة مباشرة' : 'Direct Labor',
              isAr ? 'تشغيل وطاقة' : 'Machine & Energy',
              isAr ? 'مصاريف ثابتة' : 'Fixed Overhead',
              isAr ? 'تكلفة سوء الجودة' : 'Quality Loss (COPQ)',
            ],
            datasets: [
              {
                label: `${isAr ? 'التكلفة للوحدة السليمة' : 'Cost per Good Unit'} (${baselineEconomics.config.currency})`,
                data: [
                  Number(baselineEconomics.unitMaterialCost.toFixed(2)),
                  Number(baselineEconomics.unitLaborCost.toFixed(2)),
                  Number(baselineEconomics.unitMachineCost.toFixed(2)),
                  Number(baselineEconomics.unitOverheadCost.toFixed(2)),
                  Number(baselineEconomics.unitQualityLossCost.toFixed(2)),
                ],
                backgroundColor: ['#0F766E', '#0284C7', '#6366F1', '#64748B', '#DC2626'],
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: textColor, boxWidth: 12 } } },
            scales: {
              x: { ticks: { color: textColor }, grid: { color: gridColor } },
              y: { ticks: { color: textColor }, grid: { color: gridColor } },
            },
          },
        })
      );
    }

    return () => {
      charts.forEach((c) => c.destroy());
    };
  }, [activeTab, mcReport, yamazumiReport, tocReport, physicsReport, baselineEconomics, theme, isAr]);

  const scenarioComparisons = useMemo(() => {
    if (!baselineEconomics) return [];
    return project.scenarios
      .filter((sc) => !sc.isBaseline && sc.result)
      .map((sc) => {
        const candEcon = computeShiftEconomics(
          project,
          sc.result!,
          economicsCfg,
          sc.overrides.workerCount
        );
        const capex = scenarioCapexMap[sc.id] ?? sc.overrides.capexCost ?? 0;
        return {
          scenario: sc,
          comparison: compareInvestmentScenario(sc.name, baselineEconomics, candEcon, capex),
          capex,
        };
      });
  }, [project, baselineEconomics, economicsCfg, scenarioCapexMap]);

  const tabs: Array<{ id: DecisionTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'monteCarlo', label: isAr ? 'مونت كارلو ومخاطر SLA' : 'Monte Carlo & SLA Risk', icon: Activity },
    { id: 'yamazumi', label: isAr ? 'اتزان الخط (Yamazumi) و TOC' : 'Yamazumi & TOC Optimizer', icon: BarChart3 },
    { id: 'physics', label: isAr ? 'فيزياء المصنع و6 فواقد' : 'Factory Physics & 6 Losses', icon: Gauge },
    { id: 'economics', label: isAr ? 'التكلفة الصناعية وعائد ROI' : 'Unit Cost & CAPEX ROI', icon: DollarSign },
    { id: 'fleet', label: isAr ? 'لوجستيات الرافعات وAGV' : 'Fleet & AGV Logistics', icon: Truck },
    { id: 'spaghetti', label: isAr ? 'خريطة الإسباجتي والميلك مان' : 'Spaghetti & Milk-Run', icon: Footprints },
    { id: 'calibration', label: isAr ? 'المعايرة الميدانية وشهادة V&V' : 'Plant Calibration & V&V', icon: ShieldCheck },
  ];

  return (
    <div className="h-full overflow-y-auto bg-neutral-50 dark:bg-neutral-950 p-4 sm:p-6">
      <div className="mx-auto max-w-6xl flex flex-col gap-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-red-600 shrink-0" />
              <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
                {isAr ? 'مختبر القرارات والهندسة الصناعية' : 'Industrial Decision Intelligence Lab'}
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-neutral-500">
              {isAr
                ? 'تحليل إحصائي متعدد التكرارات (95% CI)، اتزان الخطوط Yamazumi، تحسين الاختناق TOC، فيزياء المصنع، ودراسة جدوى CAPEX/ROI.'
                : 'Multi-replication Monte Carlo (95% CI), Yamazumi Line Balancing, TOC Bottleneck & Buffer Optimization, Factory Physics, and CAPEX ROI.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!result && (
              <button
                type="button"
                onClick={() => runFullShiftSimulation()}
                disabled={simWorkerBusy}
                className="flex items-center gap-1.5 rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{simWorkerBusy ? t.actions.computing : t.analytics.runShiftBtn}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportExecutivePdf}
              className="flex items-center gap-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-1.5 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:border-red-600 hover:text-red-600"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{isAr ? 'تقرير القرار التنفيذي PDF' : 'Executive Decision PDF'}</span>
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              className={`flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium ${
                isFullscreen
                  ? 'border-red-600 bg-red-600 text-white'
                  : 'border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isFullscreen ? t.actions.exitFullscreen : t.actions.fullscreen}</span>
            </button>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-1.5">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`decision-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-red-600 text-white'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: MONTE CARLO & SLA RISK */}
        {activeTab === 'monteCarlo' && (
          <div className="flex flex-col gap-4">
            <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                  {isAr ? 'إعداد دراسة مونت كارلو (تكرارات إحصائية مستقلة)' : 'Monte Carlo Multi-Replication Study Setup'}
                </h3>
                <span className="text-[11px] text-neutral-500">
                  {isAr ? 'لا تبنِ قرارات استثمارية على بذرة عشوائية واحدة' : 'Quantify 95% CI, P10/P50/P90 risk, and SLA attainment across N independent seeds'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'عدد التكرارات (N)' : 'Replications (N)'}</span>
                  <input
                    type="number"
                    min={5}
                    max={50}
                    value={mcReplications}
                    onChange={(e) => setMcReplications(Math.max(5, Math.min(50, Number(e.target.value) || 20)))}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'الهدف المطلوب (SLA)' : 'SLA Target (units)'}</span>
                  <input
                    type="number"
                    min={1}
                    value={mcSlaTarget}
                    onChange={(e) => setMcSlaTarget(Math.max(1, Number(e.target.value) || 1))}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'توزيع زمن الدورة' : 'Cycle Distribution'}</span>
                  <select
                    value={mcProcessDist}
                    onChange={(e) => setMcProcessDist(e.target.value as ProcessingTimeDistribution)}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5"
                  >
                    <option value="fixed">{isAr ? 'ثابت (Fixed)' : 'Fixed (CV=0)'}</option>
                    <option value="lognormal">{isAr ? 'لوغاريتمي طبيعي (Log-Normal)' : 'Log-Normal (Industrial)'}</option>
                    <option value="normal">{isAr ? 'طبيعي (Normal)' : 'Normal'}</option>
                    <option value="triangular">{isAr ? 'مثلثي (Triangular)' : 'Triangular'}</option>
                    <option value="uniform">{isAr ? 'منتظم (Uniform)' : 'Uniform'}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'تباين الدورة CV (%)' : 'Process CV (%)'}</span>
                  <input
                    type="number"
                    min={0}
                    max={80}
                    value={mcProcessCvPct}
                    disabled={mcProcessDist === 'fixed'}
                    onChange={(e) => setMcProcessCvPct(Math.max(0, Math.min(80, Number(e.target.value) || 0)))}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular disabled:opacity-40"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'توزيع الوصول' : 'Arrival Process'}</span>
                  <select
                    value={mcArrivalDist}
                    onChange={(e) => setMcArrivalDist(e.target.value as ArrivalDistribution)}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5"
                  >
                    <option value="fixed">{isAr ? 'منتظم ثابت' : 'Fixed Inter-arrival'}</option>
                    <option value="normal">{isAr ? 'طبيعي (±15%)' : 'Normal (CV 15%)'}</option>
                    <option value="exponential">{isAr ? 'عشوائي (Poisson/Exp)' : 'Random (Exponential)'}</option>
                  </select>
                </label>
                <div className="flex flex-col justify-end gap-1">
                  <label className="flex items-center gap-2 text-xs cursor-pointer py-1.5">
                    <input
                      type="checkbox"
                      checked={mcBreakdowns}
                      onChange={(e) => setMcBreakdowns(e.target.checked)}
                    />
                    <span>{isAr ? 'تضمين الأعطال' : 'Breakdowns'}</span>
                  </label>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-[11px] text-neutral-500 font-mono-tabular">
                  {mcRunning
                    ? `${isAr ? 'جاري التنفيذ' : 'Running'}: ${mcProgress.done} / ${mcProgress.total} (${Math.round(
                        (mcProgress.done / Math.max(1, mcProgress.total)) * 100
                      )}%)`
                    : mcReport
                    ? `${isAr ? 'آخر دراسة' : 'Last run'}: N=${mcReport.replications} · ${mcReport.executionMs.toFixed(0)} ms`
                    : isAr
                    ? 'اضغط لتشغيل الدراسة الإحصائية'
                    : 'Click Run to compute 95% confidence intervals & SLA probability'}
                </div>
                <div className="flex items-center gap-2">
                  {mcRunning ? (
                    <button
                      type="button"
                      onClick={() => {
                        mcCancelRef.current = true;
                      }}
                      className="flex items-center gap-1.5 rounded bg-neutral-800 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-700"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>{t.actions.cancel}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRunMonteCarlo}
                      className="flex items-center gap-1.5 rounded bg-red-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{isAr ? `تشغيل ${mcReplications} محاكاة مونت كارلو` : `Run ${mcReplications} Monte Carlo Replications`}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {mcReport && (
              <>
                {/* 95% CI Summary Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'متوسط الإنتاج السليم (95% CI)' : 'Mean Good Units (95% CI)'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular text-neutral-900 dark:text-neutral-100">
                      {mcReport.goodUnits.mean.toFixed(1)} ± {mcReport.goodUnits.ci95HalfWidth.toFixed(1)}
                    </div>
                    <div className="mt-0.5 text-[10px] font-mono-tabular text-neutral-500">
                      P10: {mcReport.goodUnits.p10.toFixed(0)} · P50: {mcReport.goodUnits.p50.toFixed(0)} · P90: {mcReport.goodUnits.p90.toFixed(0)}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'احتمال تحقيق هدف SLA' : 'SLA Attainment Prob.'}</div>
                    <div
                      className={`mt-1 text-lg font-semibold font-mono-tabular ${
                        mcReport.slaAttainmentProbabilityPct >= 90
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : mcReport.slaAttainmentProbabilityPct >= 60
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {mcReport.slaAttainmentProbabilityPct.toFixed(1)}%
                    </div>
                    <div className="mt-0.5 text-[10px] font-mono-tabular text-neutral-500">
                      {isAr ? `الهدف: ${mcReport.slaTargetUnits} وحدة` : `Target ≥ ${mcReport.slaTargetUnits} units`}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'OEE الخط (95% CI)' : 'Line OEE (95% CI)'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular text-red-600 dark:text-red-400">
                      {mcReport.oeePct.mean.toFixed(1)}% ± {mcReport.oeePct.ci95HalfWidth.toFixed(1)}%
                    </div>
                    <div className="mt-0.5 text-[10px] font-mono-tabular text-neutral-500">
                      {isAr ? `التوفر: ${mcReport.availabilityPct.mean.toFixed(1)}%` : `Avail: ${mcReport.availabilityPct.mean.toFixed(1)}%`}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'زمن التسليم (P50 / P90)' : 'Lead Time (P50 / P90)'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular text-neutral-900 dark:text-neutral-100">
                      {formatDuration(mcReport.avgLeadTimeSec.p50)}
                    </div>
                    <div className="mt-0.5 text-[10px] font-mono-tabular text-neutral-500">
                      P90: {formatDuration(mcReport.avgLeadTimeSec.p90)} · WIP: {mcReport.avgWip.mean.toFixed(1)}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'الدقة الإحصائية (CI/Mean)' : 'Statistical Precision'}</div>
                    <div
                      className={`mt-1 text-lg font-semibold font-mono-tabular ${
                        mcReport.precisionAdequate ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      ±{mcReport.goodUnits.ci95RelativeHalfWidthPct.toFixed(2)}%
                    </div>
                    <div className="mt-0.5 text-[10px] text-neutral-500">
                      {mcReport.precisionAdequate
                        ? isAr
                          ? 'دقة كافية للقرار (< 2.5%)'
                          : 'Decision-grade precision'
                        : isAr
                        ? `يوصى بـ N=${mcReport.recommendedReplicationsFor2PctCi}`
                        : `Recommend N=${mcReport.recommendedReplicationsFor2PctCi}`}
                    </div>
                  </div>
                </div>

                {/* Chart + Dynamic Bottleneck Shift */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="lg:col-span-2 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
                    <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mb-3">
                      {isAr ? 'توزيع الإنتاج السليم عبر التكرارات مقابل P10 وهدف SLA' : 'Replication Throughput vs Mean, P10 Risk Floor & SLA Target'}
                    </h3>
                    <div className="h-60">
                      <canvas ref={mcChartRef} />
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
                    <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mb-3">
                      {isAr ? 'تقلب نقطة الاختناق (Dynamic Bottleneck Shift)' : 'Dynamic Bottleneck Shift Frequency'}
                    </h3>
                    {mcReport.bottleneckFrequency.length === 0 ? (
                      <p className="text-xs text-neutral-500">{isAr ? 'لا توجد بيانات اختناق.' : 'No bottleneck data.'}</p>
                    ) : (
                      <div className="flex flex-col gap-2.5">
                        {mcReport.bottleneckFrequency.map((bn) => (
                          <div key={bn.stageId} className="flex flex-col gap-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-neutral-800 dark:text-neutral-200 truncate">{bn.stageName}</span>
                              <span className="font-mono-tabular font-semibold text-red-600 dark:text-red-400">
                                {bn.pct.toFixed(0)}% ({bn.count}/{mcReport.replications})
                              </span>
                            </div>
                            <div className="h-2 w-full rounded bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                              <div className="h-full bg-red-600" style={{ width: `${Math.min(100, bn.pct)}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 2: YAMAZUMI LINE BALANCING & TOC OPTIMIZER */}
        {activeTab === 'yamazumi' && (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">{isAr ? 'كفاءة اتزان الخط (LBE)' : 'Line Balance Eff. (LBE)'}</div>
                <div className="mt-1 text-lg font-semibold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                  {yamazumiReport.lineBalanceEfficiencyPct.toFixed(1)}%
                </div>
                <div className="text-[10px] font-mono-tabular text-neutral-500">
                  {isAr ? `فاقد الاتزان: ${yamazumiReport.balanceDelayPct.toFixed(1)}%` : `Balance Delay: ${yamazumiReport.balanceDelayPct.toFixed(1)}%`}
                </div>
              </div>
              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">{isAr ? 'مؤشر النعومة (SI)' : 'Smoothness Index (SI)'}</div>
                <div className="mt-1 text-lg font-semibold font-mono-tabular text-neutral-900 dark:text-neutral-100">
                  {yamazumiReport.smoothnessIndexSec.toFixed(1)}s
                </div>
                <div className="text-[10px] text-neutral-500">
                  {isAr ? '0ث = اتزان مثالي' : '0s = perfectly balanced'}
                </div>
              </div>
              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">{isAr ? 'الحد الأدنى النظري للمحطات' : 'Min Stations (N_min)'}</div>
                <div className="mt-1 text-lg font-semibold font-mono-tabular text-neutral-900 dark:text-neutral-100">
                  {yamazumiReport.theoreticalMinStations} / {yamazumiReport.actualStations}
                </div>
                <div className="text-[10px] font-mono-tabular text-neutral-500">
                  Σt = {yamazumiReport.totalWorkContentSec.toFixed(0)}s
                </div>
              </div>
              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">{isAr ? 'زمن التاكت (Takt)' : 'Line Takt Time'}</div>
                <div className="mt-1 text-lg font-semibold font-mono-tabular text-sky-700 dark:text-sky-400">
                  {yamazumiReport.taktTimeSec.toFixed(1)}s
                </div>
                <div className="text-[10px] font-mono-tabular text-neutral-500">
                  {isAr ? `الاختناق: ${yamazumiReport.bottleneckCycleSec.toFixed(1)}ث` : `Bottleneck: ${yamazumiReport.bottleneckCycleSec.toFixed(1)}s`}
                </div>
              </div>
              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">{isAr ? 'مراحل فوق التاكت' : 'Over-Takt Stages'}</div>
                <div
                  className={`mt-1 text-lg font-semibold font-mono-tabular ${
                    yamazumiReport.overTaktStages.length > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600'
                  }`}
                >
                  {yamazumiReport.overTaktStages.length}
                </div>
                <div className="text-[10px] text-neutral-500 truncate">
                  {yamazumiReport.overTaktStages[0]?.stageName || (isAr ? 'كل المراحل ضمن التاكت' : 'All within Takt')}
                </div>
              </div>
            </div>

            {yamazumiReport.tocShiftForecast && (
              <div className="rounded border border-sky-200 dark:border-sky-900 bg-sky-50/70 dark:bg-sky-950/30 p-3.5 text-xs text-sky-950 dark:text-sky-100">
                <div className="font-semibold flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-sky-600" />
                  <span>{isAr ? 'توقع انتقال الاختناق (نظرية القيود TOC)' : 'Theory of Constraints (TOC) Secondary Bottleneck Shift Forecast'}</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed">
                  {isAr
                    ? `الاختناق الحالي "${yamazumiReport.tocShiftForecast.primaryStageName}" (${yamazumiReport.tocShiftForecast.primaryCycleSec.toFixed(1)}ث / ${yamazumiReport.tocShiftForecast.primaryCapacityPerHr.toFixed(1)} وحدة/س). عند إضافة سعة متوازية (+1) له، سينتقل الاختناق إلى "${yamazumiReport.tocShiftForecast.secondaryStageName}" (${yamazumiReport.tocShiftForecast.secondaryCycleSec.toFixed(1)}ث)، وترتفع السعة النظرية للخط إلى ${yamazumiReport.tocShiftForecast.newCapacityIfPrimaryDoubledPerHr.toFixed(1)} وحدة/س (+${yamazumiReport.tocShiftForecast.theoreticalCapacityGainPct.toFixed(1)}%).`
                    : `Primary constraint "${yamazumiReport.tocShiftForecast.primaryStageName}" (${yamazumiReport.tocShiftForecast.primaryCycleSec.toFixed(1)}s, ${yamazumiReport.tocShiftForecast.primaryCapacityPerHr.toFixed(1)} u/hr). Adding +1 parallel server shifts the constraint to "${yamazumiReport.tocShiftForecast.secondaryStageName}" (${yamazumiReport.tocShiftForecast.secondaryCycleSec.toFixed(1)}s), raising theoretical line capacity to ${yamazumiReport.tocShiftForecast.newCapacityIfPrimaryDoubledPerHr.toFixed(1)} u/hr (+${yamazumiReport.tocShiftForecast.theoreticalCapacityGainPct.toFixed(1)}%).`}
                </p>
              </div>
            )}

            {/* Yamazumi Chart */}
            <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
              <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mb-3">
                {isAr ? 'مخطط يامازومي لاتزان المحطات (Yamazumi Chart vs Takt)' : 'Yamazumi Station Balance Chart vs. Takt Time'}
              </h3>
              <div className="h-64">
                <canvas ref={yamazumiChartRef} />
              </div>
            </div>

            {/* Automated TOC Optimization & Buffer Sweep */}
            <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div>
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    {isAr ? 'محرك التحسين الآلي للاختناق وحساسية المخزون الوسيط (DES Optimizer)' : 'Automated TOC Bottleneck & Buffer Sensitivity Optimizer'}
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    {isAr
                      ? 'يختبر 6 تدخلات هندسية فعلية + مسح كامل لسعة المخزن الوسيط (0 إلى 12) باستخدام محرك DES.'
                      : 'Evaluates 6 engineering levers (+1 server, Kaizen -15%, +1 operator, TPM, buffer relief) plus a 7-point buffer sweep via live DES.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRunTocStudy}
                  disabled={tocRunning}
                  className="flex items-center gap-1.5 rounded bg-red-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{tocRunning ? t.actions.computing : isAr ? 'تشغيل دراسة التحسين TOC' : 'Run TOC Optimization Study'}</span>
                </button>
              </div>

              {tocReport && (
                <div className="flex flex-col gap-4">
                  <div className="overflow-x-auto">
                    <table className="w-full text-start text-xs font-mono-tabular">
                      <thead className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[11px] text-neutral-500">
                        <tr>
                          <th className="px-3 py-2 text-start">{isAr ? 'التدخل الهندسي' : 'Engineering Intervention'}</th>
                          <th className="px-3 py-2 text-end">{isAr ? 'الإنتاج السليم' : 'Good Units'}</th>
                          <th className="px-3 py-2 text-end">{isAr ? 'المكسب Δ' : 'Gain Δ'}</th>
                          <th className="px-3 py-2 text-end">{isAr ? 'زمن التسليم' : 'Lead Time'}</th>
                          <th className="px-3 py-2 text-end">OEE %</th>
                          <th className="px-3 py-2 text-start">{isAr ? 'الاختناق الجديد' : 'New Bottleneck'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tocReport.interventions.map((inv) => (
                          <tr key={inv.id} className="border-b border-neutral-100 dark:border-neutral-800/60">
                            <td className="px-3 py-2 font-sans">
                              <div className="font-medium text-neutral-900 dark:text-neutral-100">
                                {isAr ? inv.titleAr : inv.titleEn}
                              </div>
                              <div className="text-[10px] text-neutral-500">
                                {isAr ? inv.rationaleAr : inv.rationaleEn}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-end font-semibold">{inv.goodUnits}</td>
                            <td
                              className={`px-3 py-2 text-end font-semibold ${
                                inv.deltaGoodUnits > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : inv.deltaGoodUnits < 0
                                  ? 'text-red-600'
                                  : 'text-neutral-500'
                              }`}
                            >
                              {inv.deltaGoodUnits >= 0 ? '+' : ''}
                              {inv.deltaGoodUnits} ({inv.deltaThroughputPct >= 0 ? '+' : ''}
                              {inv.deltaThroughputPct.toFixed(1)}%)
                            </td>
                            <td className="px-3 py-2 text-end">{formatDuration(inv.avgLeadTimeSec)}</td>
                            <td className="px-3 py-2 text-end">{inv.oeePct.toFixed(1)}%</td>
                            <td className="px-3 py-2 font-sans text-[11px] text-neutral-600 dark:text-neutral-300">
                              {inv.newBottleneckName}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Buffer Sensitivity Curve */}
                  <div className="border-t border-neutral-100 dark:border-neutral-800 pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <h4 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                        {isAr ? 'منحنى حساسية سعة المخزن الوسيط (Buffer Capacity vs Throughput & Lead Time)' : 'Buffer Capacity Sensitivity Curve (Throughput vs. Lead Time)'}
                      </h4>
                      <span className="rounded bg-emerald-600/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        {isAr
                          ? `نقطة الركبة الرشيقة الموصى بها: Buffer = ${tocReport.recommendedBufferCapacity}`
                          : `Recommended Lean Knee: Buffer = ${tocReport.recommendedBufferCapacity}`}
                      </span>
                    </div>
                    <div className="h-56">
                      <canvas ref={bufferChartRef} />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: FACTORY PHYSICS & SIX BIG LOSSES */}
        {activeTab === 'physics' && (
          !physicsReport ? (
            <div className="rounded border border-dashed border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-8 text-center text-xs text-neutral-500">
              {isAr ? 'قم بتشغيل المحاكاة الكاملة أولاً لعرض تحليل فيزياء المصنع والفواقد الستة.' : 'Run a full shift simulation first to view Factory Physics & Six Big Losses.'}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Operating Regime Banner */}
              <div
                className={`rounded border p-3.5 text-xs ${
                  physicsReport.operatingRegime === 'lean_sweet_spot'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100'
                    : physicsReport.operatingRegime === 'wip_starved'
                    ? 'border-sky-300 bg-sky-50 text-sky-950 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-100'
                    : 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100'
                }`}
              >
                <div className="font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{isAr ? 'تشخيص نطاق التشغيل (Hopp & Spearman Factory Physics)' : 'Factory Physics Operating Regime Diagnosis'}</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed">
                  {isAr ? physicsReport.regimeSummaryAr : physicsReport.regimeSummaryEn}
                </p>
              </div>

              {/* Factory Physics KPI Cards */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                  <div className="text-[11px] text-neutral-500">{isAr ? 'زمن التشغيل الصافي (T₀)' : 'Raw Process Time (T₀)'}</div>
                  <div className="mt-1 text-lg font-semibold font-mono-tabular">{formatDuration(physicsReport.rawProcessTimeSec)}</div>
                  <div className="text-[10px] text-neutral-500">
                    {isAr ? `كفاءة التدفق: ${physicsReport.flowEfficiencyPct.toFixed(1)}%` : `Flow Eff.: ${physicsReport.flowEfficiencyPct.toFixed(1)}%`}
                  </div>
                </div>
                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                  <div className="text-[11px] text-neutral-500">{isAr ? 'معدل الاختناق (r_b)' : 'Bottleneck Rate (r_b)'}</div>
                  <div className="mt-1 text-lg font-semibold font-mono-tabular">{physicsReport.bottleneckRatePerHr.toFixed(1)} u/hr</div>
                  <div className="text-[10px] text-neutral-500">
                    {isAr ? `الفعلي: ${physicsReport.actualTotalThroughputPerHr.toFixed(1)}` : `Actual: ${physicsReport.actualTotalThroughputPerHr.toFixed(1)} u/hr`}
                  </div>
                </div>
                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                  <div className="text-[11px] text-neutral-500">{isAr ? 'المخزون الحرج (W₀)' : 'Critical WIP (W₀)'}</div>
                  <div className="mt-1 text-lg font-semibold font-mono-tabular text-sky-700 dark:text-sky-400">
                    {physicsReport.criticalWip.toFixed(1)}
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    {isAr ? `المقاس: ${physicsReport.actualAvgWip.toFixed(1)} وحدة` : `Actual WIP: ${physicsReport.actualAvgWip.toFixed(1)}`}
                  </div>
                </div>
                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                  <div className="text-[11px] text-neutral-500">{isAr ? 'تدقيق قانون ليتل (TH×CT)' : "Little's Law (TH×CT)"}</div>
                  <div className="mt-1 text-lg font-semibold font-mono-tabular">{physicsReport.littlesLawWip.toFixed(1)}</div>
                  <div className="text-[10px] text-neutral-500">
                    {isAr ? `فارق انتقالي: ${physicsReport.littlesLawGapPct.toFixed(1)}%` : `Transient delta: ${physicsReport.littlesLawGapPct.toFixed(1)}%`}
                  </div>
                </div>
                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                  <div className="text-[11px] text-neutral-500">{isAr ? 'معيار PWC عند WIP الحالي' : 'PWC Benchmark'}</div>
                  <div className="mt-1 text-lg font-semibold font-mono-tabular">{physicsReport.pwcThroughputAtActualWip.toFixed(1)} u/hr</div>
                  <div className="text-[10px] text-neutral-500">
                    CT_PWC: {formatDuration(physicsReport.pwcCycleTimeAtActualWipSec)}
                  </div>
                </div>
              </div>

              {/* Factory Physics Envelope & Six Big Losses Charts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mb-3">
                    {isAr ? 'منحنى فيزياء المصنع: الإنتاجية مقابل WIP' : 'Factory Physics Envelope: Throughput vs. WIP'}
                  </h3>
                  <div className="h-64">
                    <canvas ref={physicsChartRef} />
                  </div>
                </div>
                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mb-3">
                    {isAr ? 'شلال الفواقد الستة الكبرى (TPM Six Big Losses)' : 'TPM / ISO 22400 Six Big Losses Breakdown'}
                  </h3>
                  <div className="h-64">
                    <canvas ref={lossesChartRef} />
                  </div>
                </div>
              </div>
            </div>
          )
        )}

        {/* TAB 4: FINANCIAL COST & CAPEX ROI */}
        {activeTab === 'economics' && (
          <div className="flex flex-col gap-4">
            {/* Cost Model Parameters */}
            <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
              <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mb-3">
                {isAr ? 'معاملات التكلفة الصناعية والاقتصاد التشغيلي (تُحفظ مع المشروع)' : 'Plant Cost & Operating Economics Parameters (Saved with Project)'}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'العملة' : 'Currency'}</span>
                  <select
                    value={economicsCfg.currency}
                    onChange={(e) => updateEconomics({ currency: e.target.value as FactoryEconomicsConfig['currency'] })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="EGP">EGP (ج.م)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="SAR">SAR (ر.س)</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'سعر بيع الوحدة' : 'Selling Price / Unit'}</span>
                  <input
                    type="number"
                    min={0}
                    value={economicsCfg.sellingPricePerUnit}
                    onChange={(e) => updateEconomics({ sellingPricePerUnit: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'تكلفة الخامة / وحدة' : 'Raw Material / Unit'}</span>
                  <input
                    type="number"
                    min={0}
                    value={economicsCfg.rawMaterialCostPerUnit}
                    onChange={(e) => updateEconomics({ rawMaterialCostPerUnit: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'أجر العامل / ساعة' : 'Labor Wage / hr'}</span>
                  <input
                    type="number"
                    min={0}
                    value={economicsCfg.workerHourlyWage}
                    onChange={(e) => updateEconomics({ workerHourlyWage: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'تشغيل المعدة / ساعة' : 'Machine Cost / hr'}</span>
                  <input
                    type="number"
                    min={0}
                    value={economicsCfg.machineHourlyOperatingCost}
                    onChange={(e) => updateEconomics({ machineHourlyOperatingCost: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'مصاريف ثابتة / وردية' : 'Fixed Overhead / Shift'}</span>
                  <input
                    type="number"
                    min={0}
                    value={economicsCfg.fixedOverheadPerShift}
                    onChange={(e) => updateEconomics({ fixedOverheadPerShift: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'تكلفة إعدام هالك' : 'Scrap Disposal / Unit'}</span>
                  <input
                    type="number"
                    min={0}
                    value={economicsCfg.scrapCostPerUnit}
                    onChange={(e) => updateEconomics({ scrapCostPerUnit: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'تكلفة إعادة التشغيل' : 'Rework Cost / Cycle'}</span>
                  <input
                    type="number"
                    min={0}
                    value={economicsCfg.reworkCostPerCycle}
                    onChange={(e) => updateEconomics({ reworkCostPerCycle: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'الورديات / يوم' : 'Shifts / Day'}</span>
                  <input
                    type="number"
                    min={1}
                    max={4}
                    value={economicsCfg.shiftsPerDay}
                    onChange={(e) => updateEconomics({ shiftsPerDay: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'أيام العمل / سنة' : 'Work Days / Year'}</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={economicsCfg.workingDaysPerYear}
                    onChange={(e) => updateEconomics({ workingDaysPerYear: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'معدل الخصم NPV (%)' : 'Discount Rate (%)'}</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={economicsCfg.annualDiscountRatePct}
                    onChange={(e) => updateEconomics({ annualDiscountRatePct: Number(e.target.value) })}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
              </div>
            </div>

            {!baselineEconomics ? (
              <div className="rounded border border-dashed border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-8 text-center text-xs text-neutral-500">
                {isAr ? 'شغّل المحاكاة الكاملة لحساب تكلفة الوحدة والربحية السنوية.' : 'Run a full shift simulation to compute unit cost and annual profitability.'}
              </div>
            ) : (
              <>
                {(baselineEconomics.isDefaultEconomics || baselineEconomics.calendarMismatchWarningEn) && (
                  <div className="flex flex-col gap-2">
                    {baselineEconomics.isDefaultEconomics && (
                      <div
                        role="note"
                        data-testid="default-economics-banner"
                        className="rounded border border-amber-300 bg-amber-50 px-3.5 py-2 text-[11px] text-amber-900 dark:border-amber-700 dark:bg-amber-950/35 dark:text-amber-200"
                      >
                        <strong>{isAr ? 'اقتصاديات افتراضية (Default Economics): ' : 'Default Economics: '}</strong>
                        {isAr
                          ? 'المشروع لم يُعرّف له بيانات اقتصادية مخصصة بعد — كل الأرقام المالية أدناه محسوبة بقيم افتراضية (ورديتان/يوم × 260 يوم). عدّل القيم أعلاه لتطابق مصنعك.'
                          : 'This project has no custom economics block yet — all financial figures below use DEFAULT_FACTORY_ECONOMICS (2 shifts/day × 260 days). Edit the parameters above to match your plant.'}
                      </div>
                    )}
                    {baselineEconomics.calendarMismatchWarningEn && (
                      <div
                        role="note"
                        data-testid="economics-calendar-warning"
                        className="rounded border border-sky-300 bg-sky-50 px-3.5 py-2 text-[11px] text-sky-950 dark:border-sky-800 dark:bg-sky-950/35 dark:text-sky-200"
                      >
                        {isAr ? baselineEconomics.calendarMismatchWarningAr : baselineEconomics.calendarMismatchWarningEn}
                      </div>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'تكلفة الوحدة السليمة' : 'Unit Production Cost'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular text-neutral-900 dark:text-neutral-100">
                      {formatCurrency(baselineEconomics.unitProductionCost, economicsCfg.currency)}
                    </div>
                    <div className="text-[10px] text-neutral-500">
                      {isAr ? `نقطة التعادل: ${baselineEconomics.breakEvenUnitsPerShift} وحدة/وردية` : `Break-even: ${baselineEconomics.breakEvenUnitsPerShift} u/shift`}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'صافي ربح الوردية' : 'Shift Net Profit'}</div>
                    <div
                      className={`mt-1 text-lg font-semibold font-mono-tabular ${
                        baselineEconomics.shiftNetProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'
                      }`}
                    >
                      {formatCurrency(baselineEconomics.shiftNetProfit, economicsCfg.currency)}
                    </div>
                    <div className="text-[10px] text-neutral-500">
                      {isAr ? `الهامش: ${baselineEconomics.grossMarginPct.toFixed(1)}%` : `Margin: ${baselineEconomics.grossMarginPct.toFixed(1)}%`}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500 flex items-center justify-between gap-1">
                      <span>{isAr ? 'صافي الربح السنوي' : 'Annual Net Profit'}</span>
                      {baselineEconomics.isDefaultEconomics && (
                        <span className="rounded bg-amber-100 dark:bg-amber-950/60 px-1 py-0.5 text-[9px] font-semibold text-amber-800 dark:text-amber-300">
                          {isAr ? 'افتراضي' : 'Default'}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                      {formatCurrency(baselineEconomics.annualNetProfit, economicsCfg.currency)}
                    </div>
                    <div className="text-[10px] text-neutral-500">
                      {isAr
                        ? `${baselineEconomics.annualScheduledHours.toFixed(0)} س/سنة (${baselineEconomics.shiftsPerYear} وردية/سنة)`
                        : `${baselineEconomics.annualScheduledHours.toFixed(0)} hrs/yr (${baselineEconomics.shiftsPerYear} shifts/yr)`}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'تكلفة سوء الجودة (COPQ/سنة)' : 'Annual COPQ Loss'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular text-red-600 dark:text-red-400">
                      {formatCurrency(baselineEconomics.copqAnnual, economicsCfg.currency)}
                    </div>
                    <div className="text-[10px] text-neutral-500">
                      {isAr ? `الوردية: ${formatCurrency(baselineEconomics.copqPerShift, economicsCfg.currency)}` : `Per shift: ${formatCurrency(baselineEconomics.copqPerShift, economicsCfg.currency)}`}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'فاقد الأعطال السنوي (TOC)' : 'Annual Downtime Loss'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular text-amber-600 dark:text-amber-400">
                      {formatCurrency(baselineEconomics.downtimeOpportunityLossAnnual, economicsCfg.currency)}
                    </div>
                    <div className="text-[10px] text-neutral-500">
                      {isAr ? 'هامش مساهمة مفقود' : 'Lost TOC margin'}
                    </div>
                  </div>
                </div>

                {/* Unit Cost Breakdown Chart */}
                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mb-3">
                    {isAr ? 'تحليل مكونات تكلفة الوحدة السليمة' : 'Cost per Good Unit Breakdown'}
                  </h3>
                  <div className="h-56">
                    <canvas ref={unitCostChartRef} />
                  </div>
                </div>

                {/* CAPEX ROI Comparison across Scenarios */}
                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 overflow-x-auto">
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mb-2">
                    {isAr ? 'مقارنة جدوى الاستثمار CAPEX / Payback / NPV بين السيناريوهات' : 'Scenario CAPEX Investment, Payback & 3-Year NPV Comparison'}
                  </h3>
                  {scenarioComparisons.length === 0 ? (
                    <p className="text-xs text-neutral-500">
                      {isAr
                        ? 'قم بإنشاء وتشغيل سيناريو واحد على الأقل في تبويب "السيناريوهات" لمقارنة العائد الاستثماري هنا.'
                        : 'Create and run at least one What-If Scenario in the Scenarios module to compare CAPEX payback and 3-Year NPV here.'}
                    </p>
                  ) : (
                    <table className="w-full text-start text-xs font-mono-tabular">
                      <thead className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[11px] text-neutral-500">
                        <tr>
                          <th className="px-3 py-2 text-start">{isAr ? 'السيناريو' : 'Scenario'}</th>
                          <th className="px-3 py-2 text-end">{isAr ? `الاستثمار CAPEX (${economicsCfg.currency})` : `CAPEX (${economicsCfg.currency})`}</th>
                          <th className="px-3 py-2 text-end">{isAr ? 'تكلفة الوحدة' : 'Unit Cost'}</th>
                          <th className="px-3 py-2 text-end">{isAr ? 'الربح الإضافي/سنة' : 'Incremental Profit/yr'}</th>
                          <th className="px-3 py-2 text-end">{isAr ? 'فترة الاسترداد' : 'Payback'}</th>
                          <th className="px-3 py-2 text-end">{isAr ? 'صافي القيمة NPV (3 سنوات)' : '3-Yr NPV'}</th>
                          <th className="px-3 py-2 text-end">{isAr ? 'التوصية' : 'Decision'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {scenarioComparisons.map(({ scenario, comparison, capex }) => (
                          <tr key={scenario.id} className="border-b border-neutral-100 dark:border-neutral-800/60">
                            <td className="px-3 py-2 font-sans font-medium">{scenario.name}</td>
                            <td className="px-3 py-2 text-end">
                              <input
                                type="number"
                                min={0}
                                step={1000}
                                value={capex}
                                onChange={(e) =>
                                  setScenarioCapexMap((prev) => ({
                                    ...prev,
                                    [scenario.id]: Math.max(0, Number(e.target.value) || 0),
                                  }))
                                }
                                className="w-28 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-0.5 text-end font-mono-tabular"
                              />
                            </td>
                            <td className="px-3 py-2 text-end">
                              {formatCurrency(comparison.scenarioUnitCost, economicsCfg.currency)}
                            </td>
                            <td
                              className={`px-3 py-2 text-end font-semibold ${
                                comparison.incrementalAnnualProfit >= 0 ? 'text-emerald-600' : 'text-red-600'
                              }`}
                            >
                              {comparison.incrementalAnnualProfit >= 0 ? '+' : ''}
                              {formatCurrency(comparison.incrementalAnnualProfit, economicsCfg.currency)}
                            </td>
                            <td className="px-3 py-2 text-end">
                              {comparison.paybackMonths !== null
                                ? `${comparison.paybackMonths.toFixed(1)} ${isAr ? 'شهر' : 'mo'}`
                                : '—'}
                            </td>
                            <td
                              className={`px-3 py-2 text-end font-semibold ${
                                comparison.npv3Year >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'
                              }`}
                            >
                              {formatCurrency(comparison.npv3Year, economicsCfg.currency)}
                            </td>
                            <td className="px-3 py-2 text-end font-sans">
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                  comparison.grade === 'strong_buy'
                                    ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-400'
                                    : comparison.grade === 'viable'
                                    ? 'bg-sky-600/15 text-sky-700 dark:text-sky-300'
                                    : comparison.grade === 'marginal'
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : 'bg-red-600/15 text-red-700 dark:text-red-400'
                                }`}
                              >
                                {comparison.grade === 'strong_buy'
                                  ? isAr ? 'استثمار ممتاز' : 'Strong Buy'
                                  : comparison.grade === 'viable'
                                  ? isAr ? 'مجدٍ اقتصادياً' : 'Viable'
                                  : comparison.grade === 'marginal'
                                  ? isAr ? 'حدّي' : 'Marginal'
                                  : isAr ? 'غير مجدٍ' : 'Negative ROI'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 5: FLEET & AGV INTRALOGISTICS */}
        {activeTab === 'fleet' && (
          <div className="flex flex-col gap-4">
            <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
              <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mb-3">
                {isAr
                  ? 'إعدادات مناولة المواد وأسطول الرافعات الشوكية / AGV (محسوبة من أبعاد التخطيط الفعلية)'
                  : 'Material Handling & Forklift / AGV Fleet Parameters (Derived from Floor Geometry)'}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'وحدات لكل باليت' : 'Units / Pallet'}</span>
                  <input
                    type="number"
                    min={1}
                    value={fleetOverrides.unitsPerPallet ?? defaultFleetCfg.unitsPerPallet}
                    onChange={(e) =>
                      setFleetOverrides((p) => ({ ...p, unitsPerPallet: Math.max(1, Number(e.target.value) || 1) }))
                    }
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'عدد المركبات (تجاوز)' : 'Active Vehicles'}</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={
                      fleetOverrides.overrideVehicleCount ??
                      Math.max(1, fleetReport?.detectedVehiclesCount ?? 1)
                    }
                    onChange={(e) =>
                      setFleetOverrides((p) => ({
                        ...p,
                        overrideVehicleCount: Math.max(1, Math.round(Number(e.target.value) || 1)),
                      }))
                    }
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'سرعة محمّل (م/ث)' : 'Loaded Speed (m/s)'}</span>
                  <input
                    type="number"
                    step={0.1}
                    min={0.2}
                    value={fleetOverrides.loadedSpeedMps ?? defaultFleetCfg.loadedSpeedMps}
                    onChange={(e) =>
                      setFleetOverrides((p) => ({ ...p, loadedSpeedMps: Math.max(0.2, Number(e.target.value) || 1) }))
                    }
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'سرعة فارغ (م/ث)' : 'Empty Speed (m/s)'}</span>
                  <input
                    type="number"
                    step={0.1}
                    min={0.2}
                    value={fleetOverrides.emptySpeedMps ?? defaultFleetCfg.emptySpeedMps}
                    onChange={(e) =>
                      setFleetOverrides((p) => ({ ...p, emptySpeedMps: Math.max(0.2, Number(e.target.value) || 1.2) }))
                    }
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'زمن رفع وتنزيل (ث)' : 'Pick + Drop (s)'}</span>
                  <input
                    type="number"
                    min={5}
                    value={fleetOverrides.pickDropTimeSec ?? defaultFleetCfg.pickDropTimeSec}
                    onChange={(e) =>
                      setFleetOverrides((p) => ({ ...p, pickDropTimeSec: Math.max(5, Number(e.target.value) || 35) }))
                    }
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'توفر البطارية (%)' : 'Battery Avail. (%)'}</span>
                  <input
                    type="number"
                    min={20}
                    max={100}
                    value={fleetOverrides.batteryAvailabilityPct ?? defaultFleetCfg.batteryAvailabilityPct}
                    onChange={(e) =>
                      setFleetOverrides((p) => ({
                        ...p,
                        batteryAvailabilityPct: Math.max(20, Math.min(100, Number(e.target.value) || 88)),
                      }))
                    }
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
              </div>
            </div>

            {!fleetReport ? (
              <div className="rounded border border-dashed border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-8 text-center text-xs text-neutral-500">
                {isAr ? 'شغّل المحاكاة الكاملة أولاً لحساب رحلات الرافعات وAGV.' : 'Run a full shift simulation first to compute forklift / AGV pallet trip demand.'}
              </div>
            ) : (
              <>
                <div
                  className={`rounded border p-3.5 text-xs ${
                    fleetReport.riskLevel === 'healthy'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100'
                      : fleetReport.riskLevel === 'tight'
                      ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100'
                      : 'border-red-300 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100'
                  }`}
                >
                  <div className="font-semibold flex items-center gap-1.5">
                    <Truck className="w-4 h-4 shrink-0" />
                    <span>{isAr ? 'تقييم سعة اللوجستيات الداخلية (Intralogistics Assessment)' : 'Intralogistics Capacity Assessment'}</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed">
                    {isAr ? fleetReport.summaryAr : fleetReport.summaryEn}
                  </p>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'إجمالي رحلات الوردية' : 'Pallet Trips / Shift'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular">{fleetReport.totalTripsPerShift}</div>
                    <div className="text-[10px] font-mono-tabular text-neutral-500">
                      {isAr
                        ? `تغذية ${fleetReport.inboundTripsPerShift} · سحب ${fleetReport.outboundTripsPerShift}`
                        : `In ${fleetReport.inboundTripsPerShift} · Out ${fleetReport.outboundTripsPerShift}`}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'مسافة الرحلة ذهاب وعودة' : 'Avg Round-Trip Dist.'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular">{fleetReport.weightedRoundTripDistM.toFixed(1)} m</div>
                    <div className="text-[10px] font-mono-tabular text-neutral-500">
                      {isAr ? `دورة الرحلة: ${fleetReport.avgTripCycleSec.toFixed(0)}ث` : `Cycle: ${fleetReport.avgTripCycleSec.toFixed(0)}s/trip`}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'استغلال الأسطول (%)' : 'Fleet Utilization'}</div>
                    <div
                      className={`mt-1 text-lg font-semibold font-mono-tabular ${
                        fleetReport.riskLevel === 'healthy'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : fleetReport.riskLevel === 'tight'
                          ? 'text-amber-600'
                          : 'text-red-600'
                      }`}
                    >
                      {fleetReport.fleetUtilizationPct.toFixed(1)}%
                    </div>
                    <div className="text-[10px] font-mono-tabular text-neutral-500">
                      {fleetReport.tripsPerHour.toFixed(1)} / {fleetReport.fleetCapacityTripsPerHr.toFixed(1)} {isAr ? 'رحلة/س' : 'trips/hr'}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'حجم الأسطول الموصى به' : 'Recommended Fleet'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular text-sky-700 dark:text-sky-400">
                      {fleetReport.requiredVehiclesForTargetUtil}
                    </div>
                    <div className="text-[10px] text-neutral-500">
                      {isAr ? `مركبات المخطط: ${fleetReport.detectedVehiclesCount}` : `On floor: ${fleetReport.detectedVehiclesCount}`}
                    </div>
                  </div>
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                    <div className="text-[11px] text-neutral-500">{isAr ? 'انتظار سحب الباليت (G/G/c)' : 'Pickup Wait (G/G/c)'}</div>
                    <div className="mt-1 text-lg font-semibold font-mono-tabular">{formatDuration(fleetReport.expectedPickupWaitSec)}</div>
                    <div className="text-[10px] text-neutral-500">
                      {isAr ? 'نموذج طوابير Allen-Cunneen' : 'Allen-Cunneen queue est.'}
                    </div>
                  </div>
                </div>

                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-x-auto">
                  <table className="w-full text-start text-xs font-mono-tabular">
                    <thead className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[11px] text-neutral-500">
                      <tr>
                        <th className="px-4 py-2 text-start">{isAr ? 'المركبة' : 'Vehicle'}</th>
                        <th className="px-3 py-2 text-start">{isAr ? 'النوع' : 'Type'}</th>
                        <th className="px-3 py-2 text-end">{isAr ? 'الرحلات / وردية' : 'Trips / Shift'}</th>
                        <th className="px-3 py-2 text-end">{isAr ? 'المسافة المقطوعة (م)' : 'Total Dist (m)'}</th>
                        <th className="px-3 py-2 text-end">{isAr ? 'زمن التشغيل' : 'Busy Time'}</th>
                        <th className="px-3 py-2 text-end">{isAr ? 'الاستغلال %' : 'Util %'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fleetReport.vehicles.map((v) => (
                        <tr key={v.id} className="border-b border-neutral-100 dark:border-neutral-800/60">
                          <td className="px-4 py-2 font-sans font-medium">{v.name}</td>
                          <td className="px-3 py-2 font-sans text-neutral-500">{v.category}</td>
                          <td className="px-3 py-2 text-end">{v.tripsAssignedPerShift.toFixed(1)}</td>
                          <td className="px-3 py-2 text-end">{v.totalTravelDistanceM.toLocaleString()} m</td>
                          <td className="px-3 py-2 text-end">{formatDuration(v.busyTimeSec)}</td>
                          <td className="px-3 py-2 text-end font-semibold">{v.utilizationPct.toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 6: EMPIRICAL PLANT CALIBRATION & V&V CERTIFICATE */}
        {activeTab === 'calibration' && (
          <div className="flex flex-col gap-4">
            <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    {isAr
                      ? 'المعايرة الميدانية مقابل سجل مصنع حقيقي (Empirical Calibration & Welch t-Test V&V)'
                      : 'Empirical Plant Calibration & Statistical V&V Certificate (Welch t-Test / MAPE)'}
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    {isAr
                      ? 'الصق بيانات الإنتاج الحقيقية (CSV من Excel أو MES) لمقارنة النموذج الرقمي بالواقع وإصدار شهادة التطابق الإحصائي.'
                      : 'Paste historical plant shift logs (CSV from Excel/MES) to validate model bias, MAPE, and Welch t-test p-value before mission-critical commitments.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLoadDemoPlantLog}
                    className="rounded border border-neutral-300 dark:border-neutral-700 px-2.5 py-1.5 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    {isAr ? 'تحميل سجل تجريبي (7 ورديات)' : 'Load 7-Shift Demo Log'}
                  </button>
                  <button
                    type="button"
                    onClick={handleParseCalibrationCsv}
                    className="rounded border border-neutral-300 dark:border-neutral-700 px-2.5 py-1.5 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    {isAr ? 'حفظ CSV بالمشروع' : 'Import CSV Rows'}
                  </button>
                  <button
                    type="button"
                    onClick={handleRunCalibration}
                    disabled={calRunning}
                    className="flex items-center gap-1.5 rounded bg-red-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{calRunning ? t.actions.computing : isAr ? 'تشغيل تدقيق المعايرة V&V' : 'Run V&V Calibration Audit'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                <div className="lg:col-span-2 flex flex-col gap-1">
                  <span className="text-[10px] font-mono-tabular text-neutral-500">
                    {isAr
                      ? 'الصيغة: ShiftLabel, GoodUnits, ScrapUnits, DowntimeMin, OeePct, LeadTimeMin'
                      : 'CSV format: ShiftLabel, GoodUnits, ScrapUnits, DowntimeMin, OeePct, LeadTimeMin'}
                  </span>
                  <textarea
                    rows={5}
                    value={calCsvText}
                    onChange={(e) => setCalCsvText(e.target.value)}
                    placeholder={`Shift-1,405,28,15,89.4,24.2\nShift-2,418,24,10,92.1,23.5\nShift-3,398,31,18,88.0,25.1`}
                    className="w-full rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 p-2 font-mono-tabular text-xs"
                  />
                </div>
                <div className="flex flex-col justify-between gap-2 rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 p-3 text-xs">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-neutral-500">{isAr ? 'تكرارات النموذج للمقارنة (N)' : 'Model Replications (N)'}</span>
                    <input
                      type="number"
                      min={5}
                      max={40}
                      value={calReplications}
                      onChange={(e) => setCalReplications(Math.max(5, Math.min(40, Number(e.target.value) || 12)))}
                      className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2.5 py-1.5 font-mono-tabular"
                    />
                  </label>
                  <div className="text-[11px] text-neutral-600 dark:text-neutral-400">
                    {isAr
                      ? `الورديات المحفوظة بالمشروع: ${calibrationRecords.length} وردية`
                      : `Saved plant shifts in project: ${calibrationRecords.length}`}
                  </div>
                  <div className="text-[10px] text-neutral-500 leading-snug">
                    {isAr
                      ? 'معيار الاعتماد: ≥ 5 ورديات حقيقية، |الانحياز| ≤ 5%، MAPE ≤ 7%، وقيمة p لاختبار Welch ≥ 0.05.'
                      : 'Certification gate: ≥ 5 real shifts, |Bias| ≤ 5%, MAPE ≤ 7%, and Welch t-test p ≥ 0.05.'}
                  </div>
                </div>
              </div>
            </div>

            {calReport && (
              <>
                <div
                  className={`rounded border p-4 text-xs ${
                    calReport.verdict === 'certified_decision_grade'
                      ? 'border-emerald-400 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-100'
                      : calReport.verdict === 'scenario_acceptable'
                      ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100'
                      : 'border-red-300 bg-red-50 text-red-950 dark:border-red-700 dark:bg-red-950/30 dark:text-red-100'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-sm flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 shrink-0" />
                      <span>{isAr ? calReport.verdictTitleAr : calReport.verdictTitleEn}</span>
                    </div>
                    <span className="font-mono-tabular text-[11px]">
                      Theil U = {calReport.theilInequalityU.toFixed(4)} · Var Ratio = {calReport.varianceRatio.toFixed(2)}
                    </span>
                  </div>
                  <ul className="mt-2 list-disc ps-5 flex flex-col gap-1 text-[11px]">
                    {(isAr ? calReport.calibrationActionsAr : calReport.calibrationActionsEn).map((act, idx) => (
                      <li key={idx}>{act}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-x-auto">
                  <table className="w-full text-start text-xs font-mono-tabular">
                    <thead className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[11px] text-neutral-500">
                      <tr>
                        <th className="px-4 py-2 text-start">{isAr ? 'المؤشر' : 'Metric'}</th>
                        <th className="px-3 py-2 text-end">{isAr ? 'المصنع الفعلي (Mean ± SD)' : 'Real Plant (Mean ± SD)'}</th>
                        <th className="px-3 py-2 text-end">{isAr ? 'النموذج الرقمي (Mean ± SD)' : 'Digital Twin (Mean ± SD)'}</th>
                        <th className="px-3 py-2 text-end">{isAr ? 'الانحياز %' : 'Bias %'}</th>
                        <th className="px-3 py-2 text-end">MAPE %</th>
                        <th className="px-3 py-2 text-end">Welch p-val</th>
                        <th className="px-3 py-2 text-end">{isAr ? 'الحالة' : 'Status'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[calReport.throughputAudit, ...calReport.secondaryAudits].map((a) => (
                        <tr key={a.metricKey} className="border-b border-neutral-100 dark:border-neutral-800/60">
                          <td className="px-4 py-2 font-sans font-medium">{isAr ? a.labelAr : a.labelEn}</td>
                          <td className="px-3 py-2 text-end">
                            {a.plantMean.toFixed(1)} ± {a.plantStdDev.toFixed(1)} {a.unit}
                          </td>
                          <td className="px-3 py-2 text-end">
                            {a.modelMean.toFixed(1)} ± {a.modelStdDev.toFixed(1)} {a.unit}
                          </td>
                          <td
                            className={`px-3 py-2 text-end font-semibold ${
                              Math.abs(a.biasPct) <= 5
                                ? 'text-emerald-600'
                                : Math.abs(a.biasPct) <= 10
                                ? 'text-amber-600'
                                : 'text-red-600'
                            }`}
                          >
                            {a.biasPct >= 0 ? '+' : ''}
                            {a.biasPct.toFixed(2)}%
                          </td>
                          <td className="px-3 py-2 text-end">{a.mapePct.toFixed(2)}%</td>
                          <td className="px-3 py-2 text-end">{a.twoTailedPValue.toFixed(3)}</td>
                          <td className="px-3 py-2 text-end font-sans font-semibold">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] ${
                                a.statisticallyConsistent
                                  ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-400'
                                  : 'bg-red-600/15 text-red-700 dark:text-red-400'
                              }`}
                            >
                              {a.statisticallyConsistent
                                ? isAr ? 'متطابق إحصائياً' : 'Consistent'
                                : isAr ? 'فارق دال' : 'Divergent'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 7: SPAGHETTI DIAGRAM & MILK-MAN LOGISTICS */}
        {activeTab === 'spaghetti' && (
          <div className="flex flex-col gap-4">
            {/* Control Panel */}
            <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                    <Footprints className="w-4 h-4 text-amber-600" />
                    <span>
                      {isAr
                        ? 'خريطة الإسباجتي وقياس مسافة وخطوات الميلك مان (Spaghetti Diagram & Milk-Run)'
                        : 'Spaghetti Diagram & Milk-Man (Water-Spider) Walking Distance & Step Study'}
                    </span>
                  </h3>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    {isAr
                      ? `نقطة الانطلاق: ${spaghettiReport.supermarketLabel} — يتم احتساب مسار تغذية المكونات والخطوات بدقة هندسية (متوسط الخطوة ${spaghettiStepLengthM} م).`
                      : `Origin: ${spaghettiReport.supermarketLabel} — Measures exact Milk-Man walking path, steps (${spaghettiStepLengthM}m/step), and Milk-Run vs. Point-to-Point savings.`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSpaghettiOverlayEnabled(true);
                    setActiveModule('layout');
                    setViewportMode('2d');
                  }}
                  className="flex items-center gap-1.5 rounded bg-amber-600 hover:bg-amber-700 px-3 py-1.5 text-xs font-medium text-white transition-colors"
                >
                  <Footprints className="w-3.5 h-3.5" />
                  <span>{isAr ? 'عرض الخريطة مباشرة على محرر 2D' : 'Show Live Overlay on 2D Floorplan'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'نمط التغذية' : 'Delivery Mode'}</span>
                  <select
                    value={spaghettiMode}
                    onChange={(e) => setSpaghettiMode(e.target.value as MilkRunDeliveryMode)}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5"
                  >
                    <option value="milk_run_loop">{isAr ? 'دورة ميلك ران مجمعة (Loop)' : 'Consolidated Milk-Run Loop'}</option>
                    <option value="point_to_point">{isAr ? 'توصيل منفصل لكل ماكينة (P2P)' : 'Point-to-Point (Per Machine)'}</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'مسار الحركة' : 'Path Metric'}</span>
                  <select
                    value={spaghettiRouting}
                    onChange={(e) => setSpaghettiRouting(e.target.value as SpaghettiRoutingMetric)}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5"
                  >
                    <option value="manhattan">{isAr ? 'ممرات متعامدة (Manhattan)' : 'Orthogonal Aisles (Manhattan)'}</option>
                    <option value="euclidean">{isAr ? 'خط مستقيم (Euclidean)' : 'Direct Line (Euclidean)'}</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'قطعة / رحلة ترولي' : 'Units / Trip'}</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={spaghettiUnitsPerTrip}
                    onChange={(e) => setSpaghettiUnitsPerTrip(Math.max(1, Number(e.target.value) || 20))}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'طول الخطوة (م)' : 'Step Length (m)'}</span>
                  <input
                    type="number"
                    min={0.4}
                    max={1.1}
                    step={0.02}
                    value={spaghettiStepLengthM}
                    onChange={(e) => setSpaghettiStepLengthM(Math.max(0.4, Math.min(1.1, Number(e.target.value) || 0.72)))}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'سرعة المشي (م/ث)' : 'Walk Speed (m/s)'}</span>
                  <input
                    type="number"
                    min={0.5}
                    max={2.2}
                    step={0.1}
                    value={spaghettiWalkSpeedMps}
                    onChange={(e) => setSpaghettiWalkSpeedMps(Math.max(0.5, Math.min(2.2, Number(e.target.value) || 1.2)))}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-neutral-500">{isAr ? 'مناولة/محطة (ث)' : 'Drop Time/Stop (s)'}</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={spaghettiHandlingSec}
                    onChange={(e) => setSpaghettiHandlingSec(Math.max(0, Number(e.target.value) || 0))}
                    className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
              </div>
            </div>

            {/* Executive KPI Cards */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">
                  {isAr ? 'طول دورة الميلك مان' : 'Single Cycle Distance'}
                </div>
                <div className="mt-1 text-lg font-semibold font-mono-tabular text-amber-700 dark:text-amber-400">
                  {(spaghettiMode === 'milk_run_loop'
                    ? spaghettiReport.milkRunLoopDistM
                    : spaghettiReport.pointToPointCycleDistM
                  ).toFixed(1)}{' '}
                  m
                </div>
                <div className="text-[10px] text-neutral-500 font-mono-tabular">
                  {spaghettiMode === 'milk_run_loop'
                    ? `${spaghettiReport.milkRunStepsPerLoop.toLocaleString()} ${isAr ? 'خطوة/دورة' : 'steps/loop'}`
                    : `${Math.round(spaghettiReport.pointToPointCycleDistM / spaghettiStepLengthM).toLocaleString()} ${isAr ? 'خطوة/دورة' : 'steps/cycle'}`}
                  {' · '}
                  {spaghettiReport.activeStopCount}/{spaghettiReport.totalStageCount}{' '}
                  {isAr ? 'محطة مغذاة' : 'fed stops'}
                </div>
              </div>

              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">
                  {isAr ? 'إجمالي خطوات الوردية' : 'Total Shift Steps'}
                </div>
                <div className="mt-1 text-lg font-semibold font-mono-tabular text-neutral-900 dark:text-neutral-100">
                  {spaghettiReport.activeTotalStepsShift.toLocaleString()}
                </div>
                <div className="text-[10px] text-neutral-500 font-mono-tabular">
                  {(spaghettiReport.activeTotalDistShiftM / 1000).toFixed(2)} km · {spaghettiReport.tripsPerShift}{' '}
                  {isAr ? 'رحلة/وردية' : 'trips/shift'}
                </div>
              </div>

              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">
                  {isAr ? 'نسبة إشغال الميلك مان' : 'Milk-Man Utilization'}
                </div>
                <div
                  className={`mt-1 text-lg font-semibold font-mono-tabular ${
                    spaghettiReport.milkManUtilizationPct > 85
                      ? 'text-red-600 dark:text-red-400'
                      : spaghettiReport.milkManUtilizationPct > 65
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {spaghettiReport.milkManUtilizationPct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-neutral-500">
                  {isAr
                    ? `العدد الموصى به: ${spaghettiReport.recommendedMilkMenCount} عامل ميلك مان (${spaghettiReport.milkRunTotalWorkMinShift.toFixed(0)} د)`
                    : `Recommended: ${spaghettiReport.recommendedMilkMenCount} Milk-Man (${spaghettiReport.milkRunTotalWorkMinShift.toFixed(0)} min)`}
                </div>
              </div>

              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">
                  {isAr ? 'وفر دورة الـ Milk-Run' : 'Milk-Run Loop Savings'}
                </div>
                <div className="mt-1 text-lg font-semibold font-mono-tabular text-emerald-600 dark:text-emerald-400">
                  {spaghettiReport.distanceSavedPct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-neutral-500 font-mono-tabular">
                  {isAr
                    ? `يوفر ${spaghettiReport.stepsSavedPerShift.toLocaleString()} خطوة (${(spaghettiReport.distanceSavedByMilkRunM / 1000).toFixed(2)} كم/وردية)`
                    : `Saves ${spaghettiReport.stepsSavedPerShift.toLocaleString()} steps (${(spaghettiReport.distanceSavedByMilkRunM / 1000).toFixed(2)} km)`}
                </div>
              </div>

              <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                <div className="text-[11px] text-neutral-500">
                  {isAr ? 'المسافة السنوية ومسار المنتج' : 'Annual Walk & Product Flow'}
                </div>
                <div className="mt-1 text-lg font-semibold font-mono-tabular text-sky-700 dark:text-sky-400">
                  {spaghettiReport.milkRunAnnualKm.toFixed(0)} km/yr
                </div>
                <div className="text-[10px] text-neutral-500 font-mono-tabular">
                  {isAr
                    ? `طول مسار المنتج: ${spaghettiReport.productFlowDistM.toFixed(1)} م`
                    : `Product Spaghetti: ${spaghettiReport.productFlowDistM.toFixed(1)} m`}
                </div>
              </div>
            </div>

            {/* Interactive SVG Factory Spaghetti Diagram */}
            <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                  <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                    {isAr ? 'مخطط الإسباجتي التفاعلي للصالة' : 'Interactive Factory Floor Spaghetti Diagram'}
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                    <span className="w-3 h-0.5 bg-amber-600 inline-block" />
                    {spaghettiMode === 'milk_run_loop'
                      ? isAr ? 'دورة الميلك مان (تغذية)' : 'Milk-Run Delivery'
                      : isAr ? 'مسار توصيل منفصل (P2P)' : 'Point-to-Point Trip'}
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                    <span className="w-3 h-0.5 bg-emerald-600 inline-block border-b border-dashed" />
                    {isAr ? 'عودة للسوبرماركت' : 'Return to Supermarket'}
                  </span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-indigo-600 dark:text-indigo-400">
                    <input
                      type="checkbox"
                      checked={spaghettiShowProductFlow}
                      onChange={(e) => setSpaghettiShowProductFlow(e.target.checked)}
                    />
                    <span>{isAr ? 'إظهار مسار تدفق المنتج' : 'Show Product Flow'}</span>
                  </label>
                </div>
                <span className="text-[11px] text-neutral-500 font-mono-tabular">
                  {project.factory.lengthM}m × {project.factory.widthM}m
                </span>
              </div>

              <div className="w-full overflow-hidden rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950">
                <svg
                  data-testid="spaghetti-svg-diagram"
                  viewBox={`-1.5 -1.5 ${project.factory.lengthM + 3} ${project.factory.widthM + 3}`}
                  className="w-full max-h-[430px] block"
                >
                  <defs>
                    <marker id="lab-arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#D97706" />
                    </marker>
                    <marker id="lab-arrow-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#EA580C" />
                    </marker>
                    <marker id="lab-arrow-emerald" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#10B981" />
                    </marker>
                    <marker id="lab-arrow-indigo" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto">
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#6366F1" />
                    </marker>
                  </defs>

                  {/* Factory floor */}
                  <rect
                    x={0}
                    y={0}
                    width={project.factory.lengthM}
                    height={project.factory.widthM}
                    fill={theme === 'dark' ? '#0f172a' : '#ffffff'}
                    stroke="#64748b"
                    strokeWidth={0.14}
                  />

                  {/* Zones */}
                  {project.factory.zones.map((z) => (
                    <g key={z.id}>
                      <rect
                        x={z.position.x - z.dimensions.length / 2}
                        y={z.position.z - z.dimensions.width / 2}
                        width={z.dimensions.length}
                        height={z.dimensions.width}
                        fill={z.color || '#cbd5e1'}
                        fillOpacity={0.14}
                        stroke={z.color || '#94a3b8'}
                        strokeWidth={0.08}
                        strokeDasharray="0.3 0.2"
                      />
                      <text
                        x={z.position.x}
                        y={z.position.z - z.dimensions.width / 2 + 0.45}
                        textAnchor="middle"
                        fontSize={0.34}
                        fill="#64748b"
                      >
                        {z.name}
                      </text>
                    </g>
                  ))}

                  {/* Layout Objects */}
                  {project.layoutObjects.map((obj) => (
                    <g
                      key={obj.id}
                      transform={`translate(${obj.geometry.position.x}, ${obj.geometry.position.z}) rotate(${obj.geometry.rotationDeg || 0})`}
                    >
                      <rect
                        x={-obj.geometry.dimensions.length / 2}
                        y={-obj.geometry.dimensions.width / 2}
                        width={obj.geometry.dimensions.length}
                        height={obj.geometry.dimensions.width}
                        rx={0.08}
                        fill={
                          obj.kind === 'conveyor'
                            ? '#cbd5e1'
                            : obj.kind === 'storage'
                            ? '#bbf7d0'
                            : '#e2e8f0'
                        }
                        fillOpacity={theme === 'dark' ? 0.35 : 0.85}
                        stroke="#475569"
                        strokeWidth={0.07}
                      />
                      {obj.kind !== 'conveyor' && (
                        <text
                          y={0.08}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={0.28}
                          fill={theme === 'dark' ? '#e2e8f0' : '#1e293b'}
                        >
                          {obj.name.length > 16 ? `${obj.name.slice(0, 15)}…` : obj.name}
                        </text>
                      )}
                    </g>
                  ))}

                  {/* Product Flow Spaghetti */}
                  {spaghettiShowProductFlow &&
                    spaghettiReport.productFlowSegments.map((seg) => (
                      <polyline
                        key={seg.id}
                        points={seg.points.map((p) => `${p.x},${p.z}`).join(' ')}
                        fill="none"
                        stroke="#6366F1"
                        strokeOpacity={0.55}
                        strokeWidth={0.12}
                        strokeDasharray="0.35 0.22"
                        markerEnd="url(#lab-arrow-indigo)"
                      />
                    ))}

                  {/* Active Milk-Man Spaghetti Routes */}
                  {(spaghettiMode === 'milk_run_loop'
                    ? spaghettiReport.milkRunSegments
                    : spaghettiReport.pointToPointSegments
                  ).map((seg) => {
                    const isReturn = seg.kind === 'return_to_supermarket';
                    const isP2P = seg.kind === 'point_to_point';
                    const mid = seg.points[Math.floor(seg.points.length / 2)] || seg.points[0];
                    return (
                      <g key={seg.id}>
                        <polyline
                          points={seg.points.map((p) => `${p.x},${p.z}`).join(' ')}
                          fill="none"
                          stroke={isReturn ? '#10B981' : isP2P ? '#EA580C' : '#D97706'}
                          strokeOpacity={0.9}
                          strokeWidth={isP2P ? 0.14 : 0.19}
                          strokeDasharray={isReturn ? '0.45 0.25' : undefined}
                          strokeLinejoin="round"
                          markerEnd={
                            isReturn
                              ? 'url(#lab-arrow-emerald)'
                              : isP2P
                              ? 'url(#lab-arrow-red)'
                              : 'url(#lab-arrow-amber)'
                          }
                        />
                        {seg.distanceM >= 1 && mid && (
                          <g transform={`translate(${mid.x}, ${mid.z - 0.18})`}>
                            <rect
                              x={-0.78}
                              y={-0.22}
                              width={1.56}
                              height={0.4}
                              rx={0.08}
                              fill={theme === 'dark' ? '#0f172a' : '#ffffff'}
                              fillOpacity={0.94}
                              stroke={isReturn ? '#10B981' : '#D97706'}
                              strokeWidth={0.05}
                            />
                            <text
                              y={0.03}
                              textAnchor="middle"
                              dominantBaseline="middle"
                              fontSize={0.24}
                              fontWeight={700}
                              fill={isReturn ? '#059669' : '#B45309'}
                            >
                              {seg.distanceM.toFixed(1)}m · {seg.steps}st
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })}

                  {/* Supermarket Origin Badge */}
                  <g transform={`translate(${spaghettiReport.supermarketPos.x}, ${spaghettiReport.supermarketPos.z})`}>
                    <circle r={0.62} fill="#10B981" fillOpacity={0.22} stroke="#059669" strokeWidth={0.09} />
                    <circle r={0.36} fill="#059669" stroke="#FFFFFF" strokeWidth={0.07} />
                    <text y={0.03} textAnchor="middle" dominantBaseline="middle" fontSize={0.26} fontWeight={800} fill="#FFFFFF">
                      SM
                    </text>
                  </g>

                  {/* Numbered Stops */}
                  {spaghettiReport.stops
                    .filter((st) => st.included)
                    .map((st) => (
                      <g key={`lab_stop_${st.stageId}`} transform={`translate(${st.stationPos.x}, ${st.stationPos.z - 0.55})`}>
                        <circle r={0.35} fill="#D97706" stroke="#FFFFFF" strokeWidth={0.07} />
                        <text y={0.03} textAnchor="middle" dominantBaseline="middle" fontSize={0.27} fontWeight={800} fill="#FFFFFF">
                          {st.stopOrder}
                        </text>
                      </g>
                    ))}
                </svg>
              </div>
            </div>

            {/* Per-Stage Feeding Matrix & Step Breakdown Table */}
            <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-x-auto">
              <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    {isAr
                      ? 'تفصيل تغذية المكونات والخطوات لكل مرحلة (حدد المراحل التي تتلقى مكونات من الميلك مان)'
                      : 'Per-Stage Component Feeding & Milk-Man Step Breakdown'}
                  </h4>
                  <p className="text-[11px] text-neutral-500">
                    {isAr
                      ? 'يستثني النظام تلقائياً مراحل التكميل بدون خامات جديدة (مثل لحام 5 و7) ويمكنك تعديل أي مرحلة يدوياً.'
                      : 'Automatically excludes finish-only/no-sheet stages (e.g., Welder 5 & 7); toggle any checkbox to customize.'}
                  </p>
                </div>
                <span className="text-[11px] font-mono-tabular text-neutral-500">
                  {isAr
                    ? `الأبعد: ${spaghettiReport.farthestStageName} (${spaghettiReport.farthestStageDistM.toFixed(1)} م)`
                    : `Farthest: ${spaghettiReport.farthestStageName} (${spaghettiReport.farthestStageDistM.toFixed(1)} m)`}
                </span>
              </div>
              <table className="w-full text-start text-xs font-mono-tabular">
                <thead className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[11px] text-neutral-500">
                  <tr>
                    <th className="px-3 py-2 text-center">{isAr ? 'مغذّاة؟' : 'Fed?'}</th>
                    <th className="px-3 py-2 text-center">#</th>
                    <th className="px-3 py-2 text-start">{isAr ? 'المرحلة' : 'Stage'}</th>
                    <th className="px-3 py-2 text-start">{isAr ? 'مصدر المكونات' : 'Source'}</th>
                    <th className="px-3 py-2 text-end">{isAr ? 'المسافة ذهاب (م)' : 'One-Way (m)'}</th>
                    <th className="px-3 py-2 text-end">{isAr ? 'ضلع الدورة (م)' : 'Loop Leg (m)'}</th>
                    <th className="px-3 py-2 text-end">{isAr ? 'خطوات/رحلة' : 'Steps/Trip'}</th>
                    <th className="px-3 py-2 text-end">{isAr ? 'خطوات/وردية' : 'Steps/Shift'}</th>
                    <th className="px-3 py-2 text-end">{isAr ? 'متر/وردية' : 'Meters/Shift'}</th>
                    <th className="px-3 py-2 text-end">{isAr ? 'الحصة %' : 'Share %'}</th>
                  </tr>
                </thead>
                <tbody>
                  {spaghettiReport.stops.map((st) => (
                    <tr
                      key={st.stageId}
                      className={`border-b border-neutral-100 dark:border-neutral-800/60 ${
                        !st.included ? 'opacity-55' : ''
                      }`}
                    >
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={st.included}
                          onChange={(e) =>
                            setSpaghettiStageOverrides((prev) => ({
                              ...prev,
                              [st.stageId]: e.target.checked,
                            }))
                          }
                        />
                      </td>
                      <td className="px-3 py-2 text-center font-semibold">
                        {st.included ? (
                          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-amber-600 text-[10px] text-white">
                            {st.stopOrder}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2 font-sans">
                        <div className="font-medium text-neutral-900 dark:text-neutral-100">
                          {st.stageCode} · {st.stageName}
                        </div>
                        <div className="text-[10px] text-neutral-500">
                          {isAr ? st.autoReasonAr : st.autoReasonEn}
                        </div>
                      </td>
                      <td className="px-3 py-2 font-sans text-[11px] text-neutral-600 dark:text-neutral-300">
                        {st.rackName || spaghettiReport.supermarketLabel}
                      </td>
                      <td className="px-3 py-2 text-end">{st.distFromSupermarketM.toFixed(1)}</td>
                      <td className="px-3 py-2 text-end">{st.included ? st.legDistInLoopM.toFixed(1) : '—'}</td>
                      <td className="px-3 py-2 text-end">
                        {st.included
                          ? spaghettiMode === 'milk_run_loop'
                            ? st.stepsPerTripLoop
                            : st.stepsPerTripP2P
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-end font-semibold text-amber-700 dark:text-amber-400">
                        {st.included ? st.stepsPerShiftActive.toLocaleString() : '0'}
                      </td>
                      <td className="px-3 py-2 text-end">{st.included ? st.metersPerShiftActive.toFixed(0) : '0'}</td>
                      <td className="px-3 py-2 text-end">{st.included ? `${st.workloadSharePct.toFixed(1)}%` : '0%'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
