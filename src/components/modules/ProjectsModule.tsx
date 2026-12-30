import React, { useEffect, useRef, useState } from 'react';
import { projectJsonText } from '../../utils/importNotes';
import { AlertTriangle, Archive, Building2, Check, Copy, Download, FolderOpen, Pencil, Plus, Save, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { createDesertAirCoolerProject } from '../../data/sampleProject';
import { createMegaFactoryReferenceProject } from '../../data/megaFactoryReferenceProject';
import {
  exportFullLibraryFromDb,
  importFullLibraryToDb,
  requestPersistentStorage,
  saveProjectToDb,
  StoragePersistenceStatus,
} from '../../storage/indexedDb';
import { APP_VERSION } from '../../utils/appVersion';
import { getT } from '../../i18n/translations';

export const ProjectsModule: React.FC = () => {
  const project = useAppStore((s) => s.project);
  const projectsList = useAppStore((s) => s.projectsList);
  const skippedStoredProjects = useAppStore((s) => s.skippedStoredProjects);
  const language = useAppStore((s) => s.language);
  const createNewProject = useAppStore((s) => s.createNewProject);
  const openProjectById = useAppStore((s) => s.openProjectById);
  const duplicateProjectById = useAppStore((s) => s.duplicateProjectById);
  const deleteProjectById = useAppStore((s) => s.deleteProjectById);
  const renameCurrentProject = useAppStore((s) => s.renameCurrentProject);
  const renameProjectById = useAppStore((s) => s.renameProjectById);
  const saveCurrentProject = useAppStore((s) => s.saveCurrentProject);
  const importProjectJson = useAppStore((s) => s.importProjectJson);
  const lastImportError = useAppStore((s) => s.lastImportError);
  const clearImportError = useAppStore((s) => s.clearImportError);
  const setViewportMode = useAppStore((s) => s.setViewportMode);
  const setToast = useAppStore((s) => s.setToast);
  const commitProjectEdit = useAppStore((s) => s.commitProjectEdit);

  const t = getT(language);
  const isAr = language === 'ar';

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const libraryInputRef = useRef<HTMLInputElement | null>(null);
  const [storageStatus, setStorageStatus] = useState<StoragePersistenceStatus | null>(null);
  const [newName, setNewName] = useState('');
  const [newFactory, setNewFactory] = useState('');
  const [newIndustry, setNewIndustry] = useState('Discrete Assembly');
  const [newL, setNewL] = useState(30);
  const [newW, setNewW] = useState(20);
  const [newH, setNewH] = useState(5);
  const [editingProjId, setEditingProjId] = useState<string | null>(null);
  const [editProjName, setEditProjName] = useState('');
  const [editProjFactory, setEditProjFactory] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [megaRefPromptOpen, setMegaRefPromptOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void requestPersistentStorage().then((res) => {
      if (active) setStorageStatus(res);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleExportFullLibrary = async () => {
    try {
      const { json, projectCount } = await exportFullLibraryFromDb(APP_VERSION);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mk_linesim_library_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setToast(
        isAr
          ? `تم تصدير المكتبة الكاملة (${projectCount} مشروع) في ملف واحد`
          : `Exported full library archive (${projectCount} project${projectCount === 1 ? '' : 's'})`,
        'success'
      );
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Library export failed', 'error');
    }
  };

  const handleImportFullLibrary = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importFullLibraryToDb(text);
      await useAppStore.getState().bootstrap();
      setToast(
        isAr
          ? `تم استيراد ${res.importedProjects} مشروع من أرشيف المكتبة${res.skippedCount > 0 ? ` (تخطي ${res.skippedCount})` : ''}`
          : `Imported ${res.importedProjects} project(s) from library archive${res.skippedCount > 0 ? ` (${res.skippedCount} skipped)` : ''}`,
        'success'
      );
    } catch (err) {
      setToast(
        isAr
          ? `تعذر استيراد المكتبة: ${err instanceof Error ? err.message : 'ملف غير صالح'}`
          : `Failed to import library: ${err instanceof Error ? err.message : 'Invalid file'}`,
        'error'
      );
    }
    e.target.value = '';
  };

  const handleExportJson = () => {
    const blob = new Blob([projectJsonText(project)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_linesim.json`;
    a.click();
    URL.revokeObjectURL(url);
    setToast(isAr ? 'تم تصدير ملف المشروع JSON' : 'Exported project JSON', 'success');
  };

  const handleExportSkipped = (idx: number) => {
    const sp = skippedStoredProjects[idx];
    if (!sp) return;
    const blob = new Blob([JSON.stringify(sp.raw, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(sp.id || sp.name).toLowerCase().replace(/[^a-z0-9]+/g, '_')}_original_stored.json`;
    a.click();
    URL.revokeObjectURL(url);
    setToast(isAr ? 'تم تصدير الملف الأصلي المحفوظ' : 'Exported the original stored project JSON', 'success');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    await importProjectJson(text);
    e.target.value = '';
  };

  const handleRestoreSample = async () => {
    const sample = createDesertAirCoolerProject();
    sample.id = `proj_sample_${Date.now().toString(36)}`;
    sample.name = isAr
      ? 'خط تجميع المبرد الصحراوي (نسخة جديدة)'
      : 'Desert Air Cooler Assembly Line (Fresh Copy)';
    await saveProjectToDb(sample);
    await useAppStore.getState().bootstrap();
    await openProjectById(sample.id);
    setToast(
      isAr ? 'تم إنشاء نسخة جديدة من مشروع الخط النموذجي' : 'Created fresh Desert Air Cooler acceptance project',
      'success'
    );
  };

  const handleOpenSavedMegaReference = async () => {
    setMegaRefPromptOpen(false);
    const existing = projectsList.find((p) => p.id === 'proj_mega_factory_ref');
    if (!existing) return;
    await openProjectById(existing.id);
    setViewportMode('3d');
    setToast(
      isAr ? 'تم فتح نسختك المحفوظة من المصنع الاسترشادي' : 'Opened your saved Mega-Factory copy',
      'success'
    );
  };

  const handleLoadFreshMegaReferenceCopy = async () => {
    setMegaRefPromptOpen(false);
    const mega = createMegaFactoryReferenceProject();
    const existingLegacy = projectsList.find((p) => p.id === 'proj_mega_factory_ref');
    if (existingLegacy) {
      // Never overwrite the user's saved copy — create a clean updated v2 copy alongside it
      mega.id = 'proj_mega_factory_ref_v2';
      mega.name = isAr
        ? 'المصنع الاسترشادي المتكامل (247م × 151م — محدث)'
        : 'Reference Mega-Factory (247m × 151m — Updated)';
    }
    await saveProjectToDb(mega);
    await useAppStore.getState().bootstrap();
    await openProjectById(mega.id);
    setViewportMode('3d');
    setToast(
      isAr
        ? 'تم تحميل النسخة المحدثة من المصنع الاسترشادي دون تعديل نسختك المحفوظة'
        : 'Loaded updated Reference Mega-Factory copy without overwriting your saved copy',
      'success'
    );
  };

  const handleLoadMegaReference = async () => {
    const updatedV2 = projectsList.find((p) => p.id === 'proj_mega_factory_ref_v2');
    const existing = projectsList.find((p) => p.id === 'proj_mega_factory_ref');
    const isLegacyCached = Boolean(
      existing &&
        existing.layoutObjects.some(
          (o) => o.id === 'mega_epoxy_conv' && o.geometry.dimensions.length >= 40
        )
    );
    if (existing && isLegacyCached) {
      // Never overwrite a cached reference project silently — ask the user first
      setMegaRefPromptOpen(true);
      return;
    }
    const target = updatedV2 || existing;
    if (target) {
      await openProjectById(target.id);
      setViewportMode('3d');
      setToast(
        isAr ? 'تم فتح المصنع الاسترشادي المتكامل (247م × 151م)' : 'Opened Mega-Factory Reference Project (247m × 151m)',
        'success'
      );
      return;
    }
    const mega = createMegaFactoryReferenceProject();
    await saveProjectToDb(mega);
    await useAppStore.getState().bootstrap();
    await openProjectById(mega.id);
    setViewportMode('3d');
    setToast(
      isAr
        ? 'تم تحميل المصنع الاسترشادي المتكامل (247م × 151م) — يمكنك حذفه لاحقاً من قائمة المشاريع'
        : 'Loaded Mega-Factory Reference Project (247m × 151m) — deletable anytime from Saved Projects',
      'success'
    );
  };

  return (
    <div className="flex flex-col gap-5 p-4 text-xs">
      {/* Active Project Metadata */}
      <section className="flex flex-col gap-2.5 border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
            {t.projects.activeProject}
          </h3>
          <button
            onClick={() => saveCurrentProject()}
            className="flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700"
          >
            <Save className="w-3 h-3" />
            <span>{t.actions.save}</span>
          </button>
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-neutral-500">{t.labels.projectName}</span>
          <input
            type="text"
            value={project.name}
            onChange={(e) =>
              renameCurrentProject(e.target.value, project.factoryName, project.industryType, project.description)
            }
            className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-neutral-500">{t.labels.factoryName}</span>
          <input
            type="text"
            value={project.factoryName}
            onChange={(e) =>
              renameCurrentProject(project.name, e.target.value, project.industryType, project.description)
            }
            className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-neutral-500">{t.labels.industry}</span>
          <input
            type="text"
            value={project.industryType}
            onChange={(e) =>
              renameCurrentProject(project.name, project.factoryName, e.target.value, project.description)
            }
            className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-neutral-500">
            {isAr ? 'المهندس / المُشغّل (لسجل التقارير PDF)' : 'Operator / Engineer (Provenance Trail)'}
          </span>
          <input
            type="text"
            data-testid="project-operator-input"
            placeholder={isAr ? 'مثال: م. مينا خيرت' : 'e.g. Eng. Mina Khairat'}
            value={project.operatorName || ''}
            onChange={(e) => {
              const val = e.target.value;
              commitProjectEdit((draft) => {
                draft.operatorName = val;
              }, true);
            }}
            className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-xs"
          />
        </label>

        <div className="flex items-center gap-2 pt-1">
          <button
            onClick={handleExportJson}
            className="flex flex-1 items-center justify-center gap-1.5 rounded border border-neutral-300 dark:border-neutral-700 px-2.5 py-1.5 text-[11px] font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.projects.exportJson}</span>
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex flex-1 items-center justify-center gap-1.5 rounded border border-neutral-300 dark:border-neutral-700 px-2.5 py-1.5 text-[11px] font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t.projects.importJson}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>

        {/* Item 19: Full Library Backup/Restore & Browser Storage Persistence Indicator */}
        <div
          data-testid="library-storage-panel"
          className="mt-1 rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 p-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-neutral-800 dark:text-neutral-200 flex items-center gap-1">
              <Archive className="w-3.5 h-3.5 text-indigo-600" />
              <span>{isAr ? `المكتبة الكاملة (${projectsList.length} مشروع)` : `Full Library (${projectsList.length} projects)`}</span>
            </span>
            {storageStatus && (
              <span
                data-testid="storage-persistence-badge"
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  storageStatus.persisted
                    ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300'
                }`}
              >
                {storageStatus.persisted ? (
                  <>
                    <ShieldCheck className="w-3 h-3" />
                    <span>{isAr ? 'تخزين محمي' : 'Persistent'}</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3 h-3" />
                    <span>{isAr ? 'غير محمي (قد يُمسح)' : 'Unprotected'}</span>
                  </>
                )}
              </span>
            )}
          </div>
          {storageStatus && !storageStatus.persisted && (
            <p className="text-[10px] leading-snug text-amber-800 dark:text-amber-300">
              {isAr
                ? 'تخزين المتصفح في وضع best-effort وقد يحذفه النظام تلقائياً. صدّر المكتبة الكاملة بانتظام للاحتفاظ بنسخة احتياطية.'
                : 'Browser storage is in best-effort mode and may be evicted. Use Export Full Library regularly to back up all projects.'}
            </p>
          )}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="export-full-library-btn"
              onClick={() => void handleExportFullLibrary()}
              className="flex flex-1 items-center justify-center gap-1 rounded border border-indigo-300 dark:border-indigo-800 bg-white dark:bg-neutral-900 px-2 py-1.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50"
            >
              <Download className="w-3 h-3" />
              <span>{isAr ? 'تصدير المكتبة الكاملة' : 'Export Full Library'}</span>
            </button>
            <button
              type="button"
              data-testid="import-full-library-btn"
              onClick={() => libraryInputRef.current?.click()}
              className="flex flex-1 items-center justify-center gap-1 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5 text-[10px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <Upload className="w-3 h-3" />
              <span>{isAr ? 'استيراد مكتبة' : 'Import Library'}</span>
            </button>
            <input
              ref={libraryInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleImportFullLibrary(e)}
              className="hidden"
            />
          </div>
        </div>
        {lastImportError && (
          <div
            role="alert"
            data-testid="json-import-error"
            className="mt-1 flex items-start justify-between gap-2 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 px-2.5 py-1.5 text-[11px] font-medium text-red-900 dark:text-red-200"
          >
            <span className="leading-snug">{lastImportError}</span>
            <button
              type="button"
              onClick={clearImportError}
              aria-label={isAr ? 'إغلاق' : 'Dismiss'}
              className="p-0.5 rounded hover:bg-red-200/60 dark:hover:bg-red-900/60 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </section>

      {skippedStoredProjects.length > 0 && (
        <section
          data-testid="skipped-stored-projects"
          className="flex flex-col gap-2 rounded border border-amber-400 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          <h3 className="text-xs font-semibold">
            {isAr
              ? `${skippedStoredProjects.length} مشروع محفوظ تعذر فتحه`
              : `${skippedStoredProjects.length} stored project(s) could not be opened`}
          </h3>
          <p className="text-[11px]">
            {isAr
              ? 'لم يُحذف أي شيء. صدّر الملف الأصلي، أضف القيم الناقصة، ثم استورده من جديد.'
              : 'Nothing was deleted. Export the original file, add the missing values, then import it again.'}
          </p>
          {skippedStoredProjects.map((sp, idx) => (
            <div key={`${sp.id}_${idx}`} className="flex flex-col gap-1 border-t border-amber-300 pt-2">
              <span className="font-medium">{sp.name}</span>
              <span className="text-[11px]">{sp.reason}</span>
              <button
                onClick={() => handleExportSkipped(idx)}
                className="flex items-center justify-center gap-1.5 self-start rounded border border-amber-500 px-2.5 py-1 text-[11px] font-medium hover:bg-amber-100 dark:hover:bg-amber-900"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isAr ? 'تصدير الملف الأصلي' : 'Export original JSON'}</span>
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Create New Project */}
      <section className="flex flex-col gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
          {t.projects.createNewFactory}
        </h3>
        <input
          type="text"
          placeholder={t.labels.projectName}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-xs"
        />
        <input
          type="text"
          placeholder={t.labels.factoryName}
          value={newFactory}
          onChange={(e) => setNewFactory(e.target.value)}
          className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-xs"
        />
        <input
          type="text"
          placeholder={t.labels.industry}
          value={newIndustry}
          onChange={(e) => setNewIndustry(e.target.value)}
          className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-xs"
        />
        <div className="grid grid-cols-3 gap-1.5">
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-neutral-500">{t.labels.length} (m)</span>
            <input
              type="number"
              min={5}
              value={newL}
              onChange={(e) => setNewL(Number(e.target.value))}
              className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 font-mono-tabular"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-neutral-500">{t.labels.width} (m)</span>
            <input
              type="number"
              min={5}
              value={newW}
              onChange={(e) => setNewW(Number(e.target.value))}
              className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 font-mono-tabular"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-neutral-500">{t.labels.height} (m)</span>
            <input
              type="number"
              min={3}
              value={newH}
              onChange={(e) => setNewH(Number(e.target.value))}
              className="rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 font-mono-tabular"
            />
          </label>
        </div>
        <div className="flex gap-1.5 pt-1">
          <button
            onClick={async () => {
              await createNewProject(newName, newFactory, newIndustry, newL, newW, newH);
              setNewName('');
              setNewFactory('');
            }}
            className="flex flex-1 items-center justify-center gap-1 rounded bg-neutral-900 dark:bg-neutral-100 px-2.5 py-1.5 text-[11px] font-medium text-white dark:text-neutral-900"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t.projects.createBlank}</span>
          </button>
          <button
            onClick={handleRestoreSample}
            className="rounded border border-neutral-300 dark:border-neutral-700 px-2.5 py-1.5 text-[11px] font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
            title={t.projects.sampleLine}
          >
            {t.projects.sampleLine}
          </button>
        </div>
        <button
          type="button"
          data-testid="btn-load-mega-reference"
          onClick={handleLoadMegaReference}
          className="mt-1 flex w-full items-center justify-center gap-1.5 rounded bg-emerald-600 hover:bg-emerald-700 px-2.5 py-2 text-[11px] font-semibold text-white shadow-sm transition-colors"
        >
          <Building2 className="w-3.5 h-3.5 shrink-0" />
          <span>
            {isAr
              ? 'فتح المصنع الاسترشادي المتكامل (247م × 151م)'
              : 'Open Reference Mega-Factory (247m × 151m)'}
          </span>
        </button>
        {megaRefPromptOpen && (
          <div
            data-testid="mega-ref-upgrade-prompt"
            className="rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 p-2 text-[11px] text-amber-950 dark:text-amber-100 space-y-2"
          >
            <p className="leading-snug font-medium">
              {isAr
                ? 'لديك نسخة محفوظة سابقة من المصنع الاسترشادي. تتوفر نسخة محدثة بدون أي تداخلات — لن يتم حذف نسختك المحفوظة:'
                : 'You have an older saved Reference Mega-Factory copy. An updated 0-collision template is available — your saved copy will not be overwritten:'}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={handleLoadFreshMegaReferenceCopy}
                className="rounded bg-emerald-600 hover:bg-emerald-700 px-2 py-1 text-[10px] font-semibold text-white"
              >
                {isAr ? 'تحميل النسخة المحدثة (كنسخة جديدة)' : 'Load Updated Template (New Copy)'}
              </button>
              <button
                type="button"
                onClick={handleOpenSavedMegaReference}
                className="rounded border border-amber-500 px-2 py-1 text-[10px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-900"
              >
                {isAr ? 'فتح نسختي المحفوظة كما هي' : 'Open My Saved Copy'}
              </button>
              <button
                type="button"
                onClick={() => setMegaRefPromptOpen(false)}
                className="rounded px-1.5 py-1 text-[10px] text-neutral-600 dark:text-neutral-300 hover:underline"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Saved Projects in IndexedDB */}
      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
          {t.projects.localProjects} ({projectsList.length})
        </h3>
        <div className="flex flex-col gap-1.5 min-w-0">
          {projectsList.map((p) => {
            const isCurrent = p.id === project.id;
            const isEditing = editingProjId === p.id;
            return (
              <div
                key={p.id}
                role={isCurrent || isEditing ? undefined : 'button'}
                tabIndex={isCurrent || isEditing ? undefined : 0}
                aria-label={isCurrent ? undefined : `${t.actions.open}: ${p.name}`}
                data-testid={`project-card-${p.id}`}
                onClick={() => {
                  if (!isCurrent && !isEditing) {
                    void openProjectById(p.id);
                  }
                }}
                onKeyDown={(e) => {
                  if (!isCurrent && !isEditing && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    void openProjectById(p.id);
                  }
                }}
                className={`rounded border p-2.5 transition-colors min-w-0 ${
                  isCurrent
                    ? 'border-red-600 bg-red-50/40 dark:bg-red-950/20'
                    : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800/50 cursor-pointer'
                }`}
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                      {p.name}
                    </div>
                    <div className="text-[11px] text-neutral-500 font-mono-tabular truncate">
                      {p.factory.lengthM}m × {p.factory.widthM}m · {p.stages.length} {t.projects.stagesLabel}
                    </div>
                    <div className="text-[10px] text-neutral-400 font-mono-tabular truncate">
                      {p.updatedAt ? new Date(p.updatedAt).toLocaleString(isAr ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''} · #{p.id.slice(-6)}
                    </div>
                  </div>
                  <div
                    className="flex items-center gap-0.5 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {!isCurrent && (
                      <button
                        type="button"
                        onClick={() => openProjectById(p.id)}
                        title={t.actions.open}
                        className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingProjId(null);
                        } else {
                          setEditingProjId(p.id);
                          setEditProjName(p.name);
                          setEditProjFactory(p.factoryName);
                        }
                      }}
                      title={t.actions.edit}
                      className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateProjectById(p.id)}
                      title={t.actions.duplicate}
                      className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={projectsList.length <= 1}
                      onClick={() => setConfirmDeleteId(confirmDeleteId === p.id ? null : p.id)}
                      title={t.actions.delete}
                      data-testid={`btn-delete-project-${p.id}`}
                      className="p-1 rounded text-red-600 hover:bg-red-100 dark:hover:bg-red-950 disabled:opacity-35"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {confirmDeleteId === p.id && (
                  <div
                    role="alertdialog"
                    data-testid={`confirm-delete-project-${p.id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 px-2.5 py-1.5 text-[11px] text-red-900 dark:text-red-200"
                  >
                    <span className="font-medium">
                      {isAr
                        ? `حذف المشروع "${p.name}" نهائياً؟`
                        : `Permanently delete "${p.name}"?`}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-0.5 text-[10px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        {isAr ? 'إلغاء' : 'Cancel'}
                      </button>
                      <button
                        type="button"
                        data-testid={`btn-confirm-delete-${p.id}`}
                        onClick={async () => {
                          setConfirmDeleteId(null);
                          await deleteProjectById(p.id);
                        }}
                        className="rounded bg-red-600 hover:bg-red-700 px-2 py-0.5 text-[10px] font-bold text-white"
                      >
                        {isAr ? 'تأكيد الحذف' : 'Confirm Delete'}
                      </button>
                    </div>
                  </div>
                )}
                {isEditing && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-2 flex flex-col gap-1.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-2 min-w-0"
                  >
                    <input
                      type="text"
                      value={editProjName}
                      onChange={(e) => setEditProjName(e.target.value)}
                      placeholder={t.labels.projectName}
                      className="w-full min-w-0 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-1.5 py-0.5 text-[11px]"
                    />
                    <input
                      type="text"
                      value={editProjFactory}
                      onChange={(e) => setEditProjFactory(e.target.value)}
                      placeholder={t.labels.factoryName}
                      className="w-full min-w-0 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-1.5 py-0.5 text-[11px]"
                    />
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingProjId(null)}
                        className="p-1 rounded border border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await renameProjectById(p.id, editProjName, editProjFactory);
                          setEditingProjId(null);
                        }}
                        className="flex items-center gap-1 rounded bg-red-600 px-2 py-0.5 text-[10px] font-medium text-white"
                      >
                        <Check className="w-3 h-3" />
                        <span>{t.actions.save}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
