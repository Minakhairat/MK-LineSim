import {
  EquipmentCategory,
  FactoryZone,
  LayoutObject,
  ProductionStage,
  ProjectData,
  StructuralColumn,
  WallOpening,
  WorkerDefinition,
} from '../types/project';

function makeEquipment(opts: {
  id: string;
  name: string;
  kind: LayoutObject['kind'];
  category: EquipmentCategory;
  x: number;
  z: number;
  length: number;
  width: number;
  height: number;
  rotationDeg?: number;
  color: string;
  layer?: LayoutObject['rendering']['layer'];
  stageId?: string;
  lineId?: string;
  processingTimeSec?: number;
  requiredOperators?: number;
  speedMps?: number;
  direction?: 1 | -1;
}): LayoutObject {
  return {
    id: opts.id,
    name: opts.name,
    kind: opts.kind,
    category: opts.category,
    templateId: `tpl_${opts.category}`,
    productionLineId: opts.lineId,
    stageId: opts.stageId,
    connectedToIds: [],
    geometry: {
      position: { x: opts.x, y: 0, z: opts.z },
      dimensions: { length: opts.length, width: opts.width, height: opts.height },
      rotationDeg: opts.rotationDeg ?? 0,
      clearanceM: 0.6,
    },
    operations: {
      processingTimeSec: opts.processingTimeSec ?? (opts.kind === 'conveyor' || opts.kind === 'storage' || opts.kind === 'vehicle' ? 0 : 36),
      setupTimeSec: 0,
      loadingTimeSec: 2,
      unloadingTimeSec: 2,
      capacity: opts.kind === 'conveyor' ? Math.max(24, Math.round(opts.length * 1.5)) : opts.kind === 'storage' ? 40 : 1,
      availability: 0.98,
      requiredOperators: opts.requiredOperators ?? (opts.kind === 'machine' || opts.kind === 'workstation' ? 1 : 0),
      speedMps: opts.speedMps,
      direction: opts.direction,
    },
    rendering: {
      color: opts.color,
      visible: true,
      locked: false,
      layer: opts.layer ?? (opts.kind === 'conveyor' ? 'conveyors' : opts.kind === 'storage' ? 'storage' : opts.kind === 'vehicle' ? 'vehicles' : 'equipment'),
    },
  };
}

/**
 * Complete Reference Mega-Factory Project ("المشروع الاسترشادي") modeled faithfully after
 * the 247m × 151m multi-department home-appliance industrial complex:
 *  - Injection Molding Hall (Mc 1400T down to Mc 90T, Extrusion, Mixers, Molds Workshop)
 *  - Epoxy Coating Line & Curing Oven (فرن الإيبوكسي وكابينة الرش)
 *  - Press Brakes, Hydraulic Presses & Spot Welders (المكابس والتنايات والبناطات)
 *  - Microwave Assembly Lines 1 & 2 + SDA Line 1
 *  - 6 Parallel Air Cooler Assembly Lines + Quality Lab + Printing
 *  - Multi-Story Walkable Administrative Office Buildings (3 Floors)
 *  - Warehouses, Mezzanines, Supermarkets, Structural Bays & Open Loading Gates
 *  - Outdoor Utility Compound (Cooling Towers, 3 Chillers, 3 Compressors, Tanks, Trucks & Sunlight)
 */
export function createMegaFactoryReferenceProject(): ProjectData {
  const now = new Date().toISOString();
  const L = 247;
  const W = 151;
  const H = 11;

  const layoutObjects: LayoutObject[] = [];
  const workers: WorkerDefinition[] = [];
  const stages: ProductionStage[] = [];

  const addWorker = (
    id: string,
    label: string,
    name: string,
    x: number,
    z: number,
    stageId: string,
    stationId: string,
    color = '#1D4ED8',
    rot = 0
  ) => {
    workers.push({
      id,
      label,
      name,
      assignedStageIds: [stageId],
      assignedStationId: stationId,
      skillCategory: 'Production & Assembly',
      skillLevel: 4,
      position: { x, y: 0, z },
      rotationDeg: rot,
      walkingSpeedMps: 1.35,
      efficiencyFactor: 1.0,
      shiftId: 'mshift_day',
      color,
    });
  };

  // ─── 1. EPOXY COATING & CURING OVEN DEPARTMENT (Top-Left: X 10..60, Z 10..38) ───
  const epoxyOven = makeEquipment({
    id: 'mega_epoxy_oven',
    name: 'فرن معالجة الإيبوكسي (Epoxy Curing Oven 18m)',
    kind: 'machine',
    category: 'painting_equipment',
    x: 34,
    z: 18,
    length: 18,
    width: 3.8,
    height: 3.8,
    color: '#D97706',
    stageId: 'mstg_epoxy',
    lineId: 'line_epoxy',
    processingTimeSec: 40,
    requiredOperators: 1,
  });
  const epoxySprayBooth = makeEquipment({
    id: 'mega_epoxy_booth',
    name: 'كابينة رش البودرة الإلكتروستاتيك (Epoxy Spray Booth)',
    kind: 'machine',
    category: 'painting_equipment',
    x: 16,
    z: 18,
    length: 9.5,
    width: 3.4,
    height: 3.4,
    color: '#EA580C',
    stageId: 'mstg_epoxy',
    lineId: 'line_epoxy',
    processingTimeSec: 36,
    requiredOperators: 1,
  });
  const epoxyPreTreat = makeEquipment({
    id: 'mega_epoxy_pretreat',
    name: 'نفق المعالجة والتجفيف المبدئي (Pre-Treatment Tunnel)',
    kind: 'machine',
    category: 'painting_equipment',
    x: 24,
    z: 27,
    length: 13,
    width: 3.0,
    height: 3.2,
    color: '#F59E0B',
    lineId: 'line_epoxy',
    processingTimeSec: 35,
    requiredOperators: 0,
  });
  const epoxyConveyor = makeEquipment({
    id: 'mega_epoxy_conv',
    name: 'خط الإيبوكسي المعلق (Epoxy Line Conveyor 37m)',
    kind: 'conveyor',
    category: 'conveyor_belt',
    x: 27.5,
    z: 22.5,
    length: 37,
    width: 1.1,
    height: 1.1,
    color: '#F97316',
    lineId: 'line_epoxy',
    speedMps: 0.75,
    direction: 1,
  });
  const epoxyLoadStation = makeEquipment({
    id: 'mega_epoxy_hang',
    name: 'محطة تعليق وتفريغ الصاج (Epoxy Loading)',
    kind: 'workstation',
    category: 'assembly_table',
    x: 49,
    z: 22.5,
    length: 4.5,
    width: 2.0,
    height: 1.0,
    color: '#FB923C',
    lineId: 'line_epoxy',
    processingTimeSec: 30,
    requiredOperators: 0,
  });
  layoutObjects.push(epoxyOven, epoxySprayBooth, epoxyPreTreat, epoxyConveyor, epoxyLoadStation);

  // ─── 2. PRESSES, PRESS BRAKES & SPOT WELDERS (Top-Middle: X 94..134, Z 12..38) ───
  const pressSpecs = [
    { id: 'mega_press_u1', name: 'تناية صاج U-Bending Press Brake 1', x: 100, z: 15, len: 4.6, wid: 2.2, h: 3.3 },
    { id: 'mega_press_u2', name: 'تناية صاج U-Bending Press Brake 2', x: 100, z: 22, len: 4.6, wid: 2.2, h: 3.3 },
    { id: 'mega_press_u3', name: 'تناية صاج U-Bending Press Brake 3', x: 100, z: 29, len: 4.6, wid: 2.2, h: 3.3 },
    { id: 'mega_press_250t', name: 'مكبس هيدروليكي ثقيل 250T (Hydraulic Press)', x: 108, z: 17, len: 3.8, wid: 2.8, h: 4.4 },
    { id: 'mega_press_160t', name: 'مكبس تشكيل وتخريم 160T (Stamping Press)', x: 108, z: 26, len: 3.4, wid: 2.5, h: 3.9 },
    { id: 'mega_press_100t', name: 'مكبس تشكيل 100T (Eccentric Press)', x: 108, z: 33, len: 3.0, wid: 2.2, h: 3.5 },
  ];
  for (let i = 0; i < pressSpecs.length; i++) {
    const p = pressSpecs[i];
    layoutObjects.push(
      makeEquipment({
        id: p.id,
        name: p.name,
        kind: 'machine',
        category: 'hydraulic_press',
        x: p.x,
        z: p.z,
        length: p.len,
        width: p.wid,
        height: p.h,
        color: '#DC2626',
        stageId: i === 0 ? 'mstg_press' : undefined,
        lineId: 'line_sheet_metal',
        processingTimeSec: 34,
        requiredOperators: i === 0 ? 1 : 0,
      })
    );
  }

  const spotWelders = [
    { id: 'mega_weld_1', name: 'بنطة لحام Motor Bracket Welding', x: 117, z: 14 },
    { id: 'mega_weld_2', name: 'بنطة لحام Top Plate Welding', x: 117, z: 20 },
    { id: 'mega_weld_3', name: 'بنطة لحام Front Short Edge Welding', x: 117, z: 26 },
    { id: 'mega_weld_4', name: 'بنطة لحام Front Long Edge Welding', x: 117, z: 32 },
    { id: 'mega_weld_5', name: 'بنطة لحام Wave Guide Box Welding', x: 125, z: 16 },
    { id: 'mega_weld_6', name: 'بنطة لحام Rear Short Edge Welding', x: 125, z: 23 },
    { id: 'mega_weld_7', name: 'بنطة لحام Rear Long Edge Welding', x: 125, z: 30 },
    { id: 'mega_weld_8', name: 'بنطة لحام Cavity Frame Spot Welder', x: 125, z: 36 },
  ];
  for (let i = 0; i < spotWelders.length; i++) {
    const sw = spotWelders[i];
    layoutObjects.push(
      makeEquipment({
        id: sw.id,
        name: sw.name,
        kind: 'machine',
        category: 'welding_machine',
        x: sw.x,
        z: sw.z,
        length: 2.3,
        width: 1.7,
        height: 2.3,
        color: '#EA580C',
        stageId: i === 0 ? 'mstg_welding' : undefined,
        lineId: 'line_sheet_metal',
        processingTimeSec: 36,
        requiredOperators: i === 0 ? 1 : 0,
      })
    );
  }

  // ─── 3. MICROWAVE ASSEMBLY LINES 1 & 2 + SDA LINE 1 (Top-Right: X 158..226, Z 18..41) ───
  const mwLines = [
    { id: 'mega_mw_line1', name: 'خط تجميع الميكروويف 1 (Microwave Line 1 — 54m)', z: 21, len: 54, stageId: 'mstg_mw_1', lineId: 'line_microwave' },
    { id: 'mega_mw_line2', name: 'خط تجميع الميكروويف 2 (Microwave Line 2 — 54m)', z: 29, len: 54, stageId: 'mstg_mw_2', lineId: 'line_microwave' },
    { id: 'mega_sda_line1', name: 'خط الأجهزة الصغيرة (SDA Line 1 — 42m)', z: 37, len: 42, stageId: 'mstg_sda', lineId: 'line_sda' },
  ];
  for (const ml of mwLines) {
    layoutObjects.push(
      makeEquipment({
        id: ml.id,
        name: ml.name,
        kind: 'conveyor',
        category: 'conveyor_belt',
        x: 192,
        z: ml.z,
        length: ml.len,
        width: 1.15,
        height: 0.9,
        color: '#0284C7',
        lineId: ml.lineId,
        speedMps: 0.75,
        direction: 1,
      })
    );
    // Assembly, Testing & Packing Workstations along each line
    const startX = 192 - ml.len / 2 + 6;
    const stepX = (ml.len - 12) / 3;
    const stCats: Array<{ suf: string; label: string; cat: EquipmentCategory; kind: LayoutObject['kind']; col: string }> = [
      { suf: 'asm1', label: 'تجميع الهيكل والموتور', cat: 'assembly_table', kind: 'workstation', col: '#0EA5E9' },
      { suf: 'asm2', label: 'تجميع الدائرة والباب', cat: 'workstation', kind: 'workstation', col: '#0284C7' },
      { suf: 'test', label: 'محطة الاختبار الكهربائي', cat: 'testing_machine', kind: 'machine', col: '#16A34A' },
      { suf: 'pack', label: 'التغليف والتعبئة النهائية', cat: 'packaging_machine', kind: 'machine', col: '#6366F1' },
    ];
    stCats.forEach((sc, idx) => {
      const sx = startX + idx * stepX;
      const sz = ml.z + (idx % 2 === 0 ? -1.8 : 1.8);
      layoutObjects.push(
        makeEquipment({
          id: `${ml.id}_${sc.suf}`,
          name: `${sc.label} — ${ml.id.includes('sda') ? 'SDA' : ml.id.endsWith('1') ? 'MW1' : 'MW2'}`,
          kind: sc.kind,
          category: sc.cat,
          x: sx,
          z: sz,
          length: 2.6,
          width: 1.4,
          height: sc.cat === 'testing_machine' || sc.cat === 'packaging_machine' ? 1.8 : 1.0,
          color: sc.col,
          stageId: idx === 0 ? ml.stageId : undefined,
          lineId: ml.lineId,
          processingTimeSec: 38,
          requiredOperators: idx === 0 ? 1 : 0,
        })
      );
    });
  }

  // ─── 4. INJECTION MOLDING HALL (Bottom-Left: X 10..106, Z 108..146) ───
  // Faithful to the 2 parallel rows of tonnage presses in latest-Model.pdf!
  const lowerInjectionRow: Array<{ code: string; len: number; wid: number; h: number }> = [
    { code: 'Mc 1400T', len: 10.5, wid: 3.1, h: 3.5 },
    { code: 'Mc 1000T #1', len: 9.2, wid: 2.8, h: 3.2 },
    { code: 'Mc 1000T #2', len: 9.2, wid: 2.8, h: 3.2 },
    { code: 'Mc 800T #1', len: 8.4, wid: 2.6, h: 3.0 },
    { code: 'Mc 800T #2', len: 8.4, wid: 2.6, h: 3.0 },
    { code: 'Mc 800T #3', len: 8.4, wid: 2.6, h: 3.0 },
    { code: 'Mc 470T #3', len: 7.0, wid: 2.3, h: 2.7 },
    { code: 'Mc 380T #1', len: 6.4, wid: 2.1, h: 2.6 },
    { code: 'Mc 380T #2', len: 6.4, wid: 2.1, h: 2.6 },
    { code: 'Mc 380T #3', len: 6.4, wid: 2.1, h: 2.6 },
    { code: 'Mc 160T #1', len: 5.0, wid: 1.8, h: 2.3 },
    { code: 'Mc 160T #2', len: 5.0, wid: 1.8, h: 2.3 },
    { code: 'Mc 90T', len: 4.4, wid: 1.6, h: 2.1 },
  ];
  let cursorX = 12;
  lowerInjectionRow.forEach((mc, idx) => {
    const cx = cursorX + mc.wid / 2;
    layoutObjects.push(
      makeEquipment({
        id: `mega_inj_low_${idx + 1}`,
        name: `ماكينة حقن بلاستيك ${mc.code}`,
        kind: 'machine',
        category: 'injection_molding',
        x: cx,
        z: 138,
        length: mc.len,
        width: mc.wid,
        height: mc.h,
        rotationDeg: 90,
        color: '#2563EB',
        stageId: idx === 0 ? 'mstg_inj_heavy' : undefined,
        lineId: 'line_injection',
        processingTimeSec: 42,
        requiredOperators: idx === 0 ? 1 : 0,
      })
    );
    cursorX += mc.wid + 3.4;
  });

  const upperInjectionRow: Array<{ code: string; len: number; wid: number; h: number }> = [
    { code: 'Mc 650T #1', len: 7.8, wid: 2.5, h: 2.9 },
    { code: 'Mc 650T #2', len: 7.8, wid: 2.5, h: 2.9 },
    { code: 'Mc 600T #1', len: 7.5, wid: 2.4, h: 2.8 },
    { code: 'Mc 600T #2', len: 7.5, wid: 2.4, h: 2.8 },
    { code: 'Mc 600T #3', len: 7.5, wid: 2.4, h: 2.8 },
    { code: 'Mc 470T #1', len: 7.0, wid: 2.3, h: 2.7 },
    { code: 'Mc 470T #2', len: 7.0, wid: 2.3, h: 2.7 },
    { code: 'Mc 280T #1', len: 5.8, wid: 2.0, h: 2.4 },
    { code: 'Mc 280T #2', len: 5.8, wid: 2.0, h: 2.4 },
    { code: 'Mc 280T #3', len: 5.8, wid: 2.0, h: 2.4 },
    { code: 'Mc 280T #4', len: 5.8, wid: 2.0, h: 2.4 },
    { code: 'Mc 120T #1', len: 4.8, wid: 1.7, h: 2.2 },
    { code: 'Mc 120T #2', len: 4.8, wid: 1.7, h: 2.2 },
    { code: 'Mc 120T #3', len: 4.8, wid: 1.7, h: 2.2 },
  ];
  let cursorUpperX = 12;
  upperInjectionRow.forEach((mc, idx) => {
    const cx = cursorUpperX + mc.wid / 2;
    layoutObjects.push(
      makeEquipment({
        id: `mega_inj_up_${idx + 1}`,
        name: `ماكينة حقن بلاستيك ${mc.code}`,
        kind: 'machine',
        category: 'injection_molding',
        x: cx,
        z: 117,
        length: mc.len,
        width: mc.wid,
        height: mc.h,
        rotationDeg: 90,
        color: '#1D4ED8',
        stageId: idx === 0 ? 'mstg_inj_med' : undefined,
        lineId: 'line_injection',
        processingTimeSec: 36,
        requiredOperators: idx === 0 ? 1 : 0,
      })
    );
    cursorUpperX += mc.wid + 3.2;
  });

  // Support Equipment in Injection & Workshop Wing (Molds Workshop, Mixers, Extrusion, Electrical Room)
  layoutObjects.push(
    makeEquipment({
      id: 'mega_extrusion_1',
      name: 'خط بثق البلاستيك 1 (Extrusion Line 1)',
      kind: 'machine',
      category: 'cnc_machine',
      x: 112,
      z: 112,
      length: 9.0,
      width: 2.4,
      height: 2.6,
      color: '#0F766E',
      lineId: 'line_injection',
      processingTimeSec: 40,
      requiredOperators: 0,
    }),
    makeEquipment({
      id: 'mega_extrusion_2',
      name: 'خط بثق البلاستيك 2 (Extrusion Line 2)',
      kind: 'machine',
      category: 'cnc_machine',
      x: 112,
      z: 119,
      length: 9.0,
      width: 2.4,
      height: 2.6,
      color: '#0F766E',
      lineId: 'line_injection',
      processingTimeSec: 40,
      requiredOperators: 0,
    }),
    makeEquipment({
      id: 'mega_mixer_1',
      name: 'منطقة خلط الخامات 1 (Mixing Area 57KW)',
      kind: 'machine',
      category: 'filling_machine',
      x: 112,
      z: 130,
      length: 5.0,
      width: 3.0,
      height: 3.1,
      color: '#7C3AED',
      processingTimeSec: 30,
      requiredOperators: 0,
    }),
    makeEquipment({
      id: 'mega_mixer_2',
      name: 'منطقة خلط الخامات 2 (Mixing Area 57KW)',
      kind: 'machine',
      category: 'filling_machine',
      x: 112,
      z: 138,
      length: 5.0,
      width: 3.0,
      height: 3.1,
      color: '#7C3AED',
      processingTimeSec: 30,
      requiredOperators: 0,
    }),
    makeEquipment({
      id: 'mega_molds_cnc',
      name: 'ورشة صيانة الاسطمبات CNC (Molds Workshop 30KW)',
      kind: 'machine',
      category: 'cnc_machine',
      x: 124,
      z: 134,
      length: 5.2,
      width: 3.0,
      height: 2.8,
      color: '#475569',
      processingTimeSec: 45,
      requiredOperators: 0,
    }),
    makeEquipment({
      id: 'mega_elec_tr',
      name: 'غرفة المحولات ولوحات الجهد المنخفض (Transformer & LV Panels)',
      kind: 'machine',
      category: 'material_handling',
      x: 5,
      z: 134,
      length: 4.5,
      width: 8.0,
      height: 3.0,
      color: '#B45309',
      processingTimeSec: 0,
      requiredOperators: 0,
    })
  );

  // ─── 5. AIR COOLER ASSEMBLY LINES (6 Parallel 56m Lines, Bottom-Right: X 162..226, Z 108..146) ───
  const airCoolerZ = [109, 116, 123, 130, 137, 144];
  airCoolerZ.forEach((az, idx) => {
    const bankLabel = idx < 3 ? `بنك A - خط ${idx + 1}` : `بنك B - خط ${idx - 2}`;
    const convId = `mega_ac_line_${idx + 1}`;
    layoutObjects.push(
      makeEquipment({
        id: convId,
        name: `خط تجميع المبرد الصحراوي ${idx + 1} (Air Cooler Line — ${bankLabel})`,
        kind: 'conveyor',
        category: 'conveyor_belt',
        x: 194,
        z: az,
        length: 56,
        width: 1.15,
        height: 0.9,
        color: '#059669',
        lineId: 'line_air_cooler',
        speedMps: 0.75,
        direction: 1,
      })
    );
    // Add 3 rich stations along each Air Cooler line
    const stPositions = [174, 194, 214];
    const stMeta: Array<{ suf: string; title: string; cat: EquipmentCategory; kind: LayoutObject['kind']; col: string }> = [
      { suf: 'asm', title: 'تجميع الجسم والمروحة', cat: 'assembly_table', kind: 'workstation', col: '#10B981' },
      { suf: 'test', title: 'فحص التشغيل والمضخة', cat: 'testing_machine', kind: 'machine', col: '#14B8A6' },
      { suf: 'pack', title: 'التغليف والكرتنة', cat: 'packaging_machine', kind: 'machine', col: '#0D9488' },
    ];
    stMeta.forEach((m, si) => {
      layoutObjects.push(
        makeEquipment({
          id: `${convId}_${m.suf}`,
          name: `${m.title} — خط مبرد ${idx + 1}`,
          kind: m.kind,
          category: m.cat,
          x: stPositions[si],
          z: az - 1.75,
          length: 2.6,
          width: 1.35,
          height: m.kind === 'machine' ? 1.85 : 1.0,
          color: m.col,
          stageId: idx === 0 && si === 0 ? 'mstg_ac_asm' : idx === 0 && si === 1 ? 'mstg_ac_test' : idx === 0 && si === 2 ? 'mstg_ac_pack' : undefined,
          lineId: 'line_air_cooler',
          processingTimeSec: si === 0 ? 40 : si === 1 ? 35 : 32,
          requiredOperators: idx === 0 ? 1 : 0,
        })
      );
    });
  });

  // Printing & Quality Lab in Air Cooler Hall
  layoutObjects.push(
    makeEquipment({
      id: 'mega_printing',
      name: 'قسم الطباعة والباركود (Printing Station)',
      kind: 'machine',
      category: 'labeling_machine',
      x: 152,
      z: 112,
      length: 4.0,
      width: 2.2,
      height: 2.1,
      color: '#8B5CF6',
      lineId: 'line_air_cooler',
      processingTimeSec: 25,
      requiredOperators: 0,
    }),
    makeEquipment({
      id: 'mega_quality_lab',
      name: 'معمل الجودة والاختبارات (Quality Lab)',
      kind: 'machine',
      category: 'testing_machine',
      x: 234,
      z: 141,
      length: 6.5,
      width: 3.4,
      height: 2.3,
      color: '#16A34A',
      stageId: 'mstg_qc',
      lineId: 'line_air_cooler',
      processingTimeSec: 32,
      requiredOperators: 1,
    })
  );

  // ─── 6. WAREHOUSE RACKS & FORKLIFTS (Middle Bays & Supermarkets) ───
  const rackCoords: Array<{ x: number; z: number; label: string; length?: number }> = [
    // Microwave Components Warehouse (11m racks with 4m forklift aisle between A/B and C/D)
    { x: 64, z: 20, label: 'رفوف مكونات الميكروويف A', length: 11 },
    { x: 64, z: 30, label: 'رفوف مكونات الميكروويف B', length: 11 },
    { x: 80, z: 20, label: 'رفوف مكونات الميكروويف C', length: 11 },
    { x: 80, z: 30, label: 'رفوف مكونات الميكروويف D', length: 11 },
    // Microwave & Finished Goods Warehouses (Middle Left/Center)
    { x: 20, z: 60, label: 'رفوف تام الميكروويف 1' },
    { x: 20, z: 74, label: 'رفوف تام الميكروويف 2' },
    { x: 42, z: 60, label: 'رفوف تام الميكروويف 3' },
    { x: 42, z: 74, label: 'رفوف تام الميكروويف 4' },
    { x: 76, z: 60, label: 'رفوف المنتج التام 1' },
    { x: 76, z: 74, label: 'رفوف المنتج التام 2' },
    { x: 102, z: 60, label: 'رفوف المنتج التام 3' },
    { x: 102, z: 74, label: 'رفوف المنتج التام 4' },
    // 4x Mezzanine Warehouses
    { x: 138, z: 60, label: 'مخزن ميزانين 1' },
    { x: 138, z: 74, label: 'مخزن ميزانين 2' },
    { x: 168, z: 60, label: 'مخزن ميزانين 3' },
    { x: 168, z: 74, label: 'مخزن ميزانين 4' },
    // CKD & Air Cooler Components
    { x: 206, z: 60, label: 'مخزن CKD 1' },
    { x: 206, z: 74, label: 'مخزن مكونات المبرد 2' },
    { x: 230, z: 60, label: 'مخزن مكونات المبرد 3' },
    { x: 230, z: 74, label: 'مخزن مكونات المبرد 4' },
    // Supermarkets
    { x: 144, z: 20, label: 'سوبرماركت الميكروويف' },
    { x: 144, z: 31, label: 'سوبرماركت الميكروويف 2' },
    { x: 146, z: 124, label: 'سوبرماركت المبرد الصحراوي 1' },
    { x: 146, z: 138, label: 'سوبرماركت المبرد الصحراوي 2' },
  ];
  rackCoords.forEach((rk, idx) => {
    layoutObjects.push(
      makeEquipment({
        id: `mega_rack_${idx + 1}`,
        name: rk.label,
        kind: 'storage',
        category: 'storage_rack',
        x: rk.x,
        z: rk.z,
        length: rk.length ?? 14,
        width: 2.4,
        height: 5.2,
        color: '#475569',
        layer: 'storage',
      })
    );
  });

  // Electric Forklifts in main aisles
  const forkliftCoords = [
    { x: 52, z: 96, rot: 0, name: 'كلارك كهرباء 1 (ممر الإنتاج)' },
    { x: 128, z: 96, rot: 180, name: 'كلارك كهرباء 2 (ممر المخازن)' },
    { x: 196, z: 96, rot: 0, name: 'كلارك كهرباء 3 (صالة المبرد)' },
    { x: 86, z: 45, rot: 0, name: 'كلارك كهرباء 4 (الممر الشمالي)' },
  ];
  forkliftCoords.forEach((fk, idx) => {
    layoutObjects.push(
      makeEquipment({
        id: `mega_forklift_${idx + 1}`,
        name: fk.name,
        kind: 'vehicle',
        category: 'forklift',
        x: fk.x,
        z: fk.z,
        length: 2.8,
        width: 1.35,
        height: 2.2,
        rotationDeg: fk.rot,
        color: '#EAB308',
        layer: 'vehicles',
      })
    );
  });

  // ─── 7. PRODUCTION STAGES & OPERATORS (Balanced DES Value Stream, 0 Validation Errors) ───
  const stageDefs: Array<{
    id: string;
    code: string;
    name: string;
    objIds: string[];
    time: number;
    wx: number;
    wz: number;
    wColor: string;
  }> = [
    { id: 'mstg_inj_heavy', code: 'OP-10', name: 'حقن البلاستيك الثقيل (1400T–800T)', objIds: ['mega_inj_low_1'], time: 42, wx: 15, wz: 130, wColor: '#2563EB' },
    { id: 'mstg_inj_med', code: 'OP-20', name: 'حقن البلاستيك المتوسط (650T–120T)', objIds: ['mega_inj_up_1'], time: 36, wx: 15, wz: 112, wColor: '#1D4ED8' },
    { id: 'mstg_press', code: 'OP-30', name: 'التشكيل والمكابس والتنايات (Presses)', objIds: ['mega_press_u1'], time: 34, wx: 100, wz: 17.5, wColor: '#DC2626' },
    { id: 'mstg_welding', code: 'OP-40', name: 'البناطات ولحام الهياكل (Spot Welding)', objIds: ['mega_weld_1'], time: 36, wx: 117, wz: 16.5, wColor: '#EA580C' },
    { id: 'mstg_epoxy', code: 'OP-50', name: 'الرش وفرن الإيبوكسي (Epoxy Oven)', objIds: ['mega_epoxy_booth', 'mega_epoxy_oven'], time: 40, wx: 34, wz: 21.5, wColor: '#D97706' },
    { id: 'mstg_mw_1', code: 'OP-60', name: 'تجميع خط الميكروويف 1', objIds: ['mega_mw_line1_asm1'], time: 38, wx: 171, wz: 18, wColor: '#0284C7' },
    { id: 'mstg_mw_2', code: 'OP-70', name: 'تجميع خط الميكروويف 2', objIds: ['mega_mw_line2_asm1'], time: 38, wx: 171, wz: 26, wColor: '#0EA5E9' },
    { id: 'mstg_sda', code: 'OP-80', name: 'تجميع الأجهزة الصغيرة SDA', objIds: ['mega_sda_line1_asm1'], time: 35, wx: 177, wz: 34, wColor: '#38BDF8' },
    { id: 'mstg_ac_asm', code: 'OP-90', name: 'تجميع خطوط المبرد الصحراوي (6 خطوط)', objIds: ['mega_ac_line_1_asm'], time: 40, wx: 174, wz: 106, wColor: '#059669' },
    { id: 'mstg_ac_test', code: 'OP-100', name: 'اختبار التشغيل والمضخات', objIds: ['mega_ac_line_1_test'], time: 35, wx: 194, wz: 106, wColor: '#10B981' },
    { id: 'mstg_ac_pack', code: 'OP-110', name: 'التغليف والكرتنة النهائية', objIds: ['mega_ac_line_1_pack'], time: 32, wx: 214, wz: 106, wColor: '#0D9488' },
    { id: 'mstg_qc', code: 'OP-120', name: 'فحص معمل الجودة والاعتماد (Quality Lab)', objIds: ['mega_quality_lab'], time: 32, wx: 234, wz: 137.5, wColor: '#16A34A' },
  ];

  stageDefs.forEach((sd, idx) => {
    const wId = `mega_wrk_${idx + 1}`;
    addWorker(wId, `W-${String(idx + 1).padStart(2, '0')}`, `مشغل ${sd.code}`, sd.wx, sd.wz, sd.id, sd.objIds[0], sd.wColor);
    const workerCount = sd.objIds.length > 1 ? 2 : 1;
    if (sd.objIds.length > 1) {
      addWorker(
        `mega_wrk_${idx + 1}_b`,
        `W-${String(idx + 1).padStart(2, '0')}B`,
        `مشغل ${sd.code} (مساعد)`,
        sd.wx - 14,
        sd.wz,
        sd.id,
        sd.objIds[1],
        sd.wColor
      );
    }
    stages.push({
      id: sd.id,
      code: sd.code,
      name: sd.name,
      description: sd.name,
      processingTimeSec: sd.time,
      setupTimeSec: 0,
      loadingTimeSec: 0,
      unloadingTimeSec: 0,
      requiredWorkers: workerCount,
      requiredMachines: 1,
      inputQty: 1,
      outputQty: 1,
      scrapRate: 0.005,
      reworkProbability: 0.005,
      bufferCapacity: 30,
      predecessorIds: idx > 0 ? [stageDefs[idx - 1].id] : [],
      successorIds: idx < stageDefs.length - 1 ? [stageDefs[idx + 1].id] : [],
      assignedObjectIds: sd.objIds,
      batchSize: 1,
    });
  });

  // Extra floor operators visually stationed along Air Cooler lines for realism
  [116, 123, 130, 137, 144].forEach((az, i) => {
    addWorker(
      `mega_wrk_ac_extra_${i + 1}`,
      `W-AC${i + 2}`,
      `فني تجميع خط مبرد ${i + 2}`,
      184 + i * 5,
      az - 1.5,
      'mstg_ac_asm',
      `mega_ac_line_${i + 2}_asm`,
      '#10B981'
    );
  });

  // ─── 8. STRUCTURAL STEEL COLUMNS (Realistic 24m × 25m Hangar Bay Grid) ───
  const columns: StructuralColumn[] = [];
  const colXs = [30, 62, 94, 126, 158, 190, 222];
  const colZs = [44, 92];
  colXs.forEach((cx, xi) => {
    colZs.forEach((cz, zi) => {
      columns.push({
        id: `mcol_${xi}_${zi}`,
        label: `C-${xi + 1}${zi === 0 ? 'A' : 'B'}`,
        x: cx,
        z: cz,
        width: 0.55,
        depth: 0.55,
      });
    });
  });

  // ─── 9. FACTORY ZONES (Including 3-Story Walkable Admin Buildings!) ───
  const zones: FactoryZone[] = [
    {
      id: 'mzone_admin_main',
      name: 'المبنى الإداري الرئيسي والمعامل (3 أدوار)',
      type: 'employee',
      position: { x: 196, y: 0, z: 7 },
      dimensions: { length: 36, width: 12 },
      rotationDeg: 0,
      color: '#4F46E5',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_admin_west',
      name: 'مكاتب إدارية ومعامل غرب (3 أدوار)',
      type: 'employee',
      position: { x: 78, y: 0, z: 7 },
      dimensions: { length: 24, width: 10 },
      rotationDeg: 0,
      color: '#6366F1',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_epoxy',
      name: 'قسم فرن وخط الإيبوكسي (Epoxy Line)',
      type: 'safety',
      position: { x: 32, y: 0, z: 22 },
      dimensions: { length: 50, width: 28 },
      rotationDeg: 0,
      color: '#F59E0B',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_mw_comp',
      name: 'مخزن خامات الميكروويف (Microwave Components)',
      type: 'raw_storage',
      position: { x: 74, y: 0, z: 26 },
      dimensions: { length: 30, width: 24 },
      rotationDeg: 0,
      color: '#64748B',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_weld_press',
      name: 'قسم المكابس والتنايات والبناطات (Welding & Bending 220KW)',
      type: 'safety',
      position: { x: 113, y: 0, z: 25 },
      dimensions: { length: 38, width: 28 },
      rotationDeg: 0,
      color: '#DC2626',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_mw_supermarket',
      name: 'سوبرماركت الميكروويف (Microwave Supermarket)',
      type: 'raw_storage',
      position: { x: 144, y: 0, z: 25 },
      dimensions: { length: 18, width: 26 },
      rotationDeg: 0,
      color: '#0284C7',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_mw_lines',
      name: 'خطوط تجميع الميكروويف و SDA',
      type: 'safety',
      position: { x: 196, y: 0, z: 29 },
      dimensions: { length: 76, width: 26 },
      rotationDeg: 0,
      color: '#0EA5E9',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_mw_fg',
      name: 'مخزن تام الميكروويف (Microwave Finished Goods)',
      type: 'finished_storage',
      position: { x: 32, y: 0, z: 68 },
      dimensions: { length: 54, width: 34 },
      rotationDeg: 0,
      color: '#10B981',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_fg_center',
      name: 'مخازن المنتج التام (Finished Goods Warehouses)',
      type: 'finished_storage',
      position: { x: 90, y: 0, z: 68 },
      dimensions: { length: 56, width: 34 },
      rotationDeg: 0,
      color: '#059669',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_mezzanine',
      name: '4× مخزن ميزانين (Mezzanine Warehouses)',
      type: 'raw_storage',
      position: { x: 154, y: 0, z: 68 },
      dimensions: { length: 64, width: 34 },
      rotationDeg: 0,
      color: '#475569',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_ckd',
      name: 'مخزن CKD ومكونات المبرد الصحراوي',
      type: 'raw_storage',
      position: { x: 217, y: 0, z: 68 },
      dimensions: { length: 52, width: 34 },
      rotationDeg: 0,
      color: '#64748B',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_injection',
      name: 'صالة ماكينات الحقن البلاستيك (Mc 1400T..90T)',
      type: 'safety',
      position: { x: 55, y: 0, z: 127 },
      dimensions: { length: 98, width: 42 },
      rotationDeg: 0,
      color: '#2563EB',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_molds_mix',
      name: 'ورشة الاسطمبات والبثق والخلط (144KW)',
      type: 'maintenance',
      position: { x: 118, y: 0, z: 127 },
      dimensions: { length: 24, width: 40 },
      rotationDeg: 0,
      color: '#7C3AED',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_ac_supermarket',
      name: 'سوبرماركت المبرد الصحراوي والطباعة',
      type: 'raw_storage',
      position: { x: 147, y: 0, z: 127 },
      dimensions: { length: 24, width: 40 },
      rotationDeg: 0,
      color: '#0284C7',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_ac_lines',
      name: 'خطوط تجميع المبرد الصحراوي (6 Lines) ومعمل الجودة',
      type: 'safety',
      position: { x: 199, y: 0, z: 127 },
      dimensions: { length: 76, width: 42 },
      rotationDeg: 0,
      color: '#10B981',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_aisle_main',
      name: 'ممر الكلاركات الرئيسي',
      type: 'forklift_aisle',
      position: { x: 124, y: 0, z: 96 },
      dimensions: { length: 238, width: 8 },
      rotationDeg: 0,
      color: '#D97706',
      locked: false,
      visible: true,
    },
    {
      id: 'mzone_aisle_north',
      name: 'ممر الحركة الشمالي',
      type: 'forklift_aisle',
      position: { x: 124, y: 0, z: 45 },
      dimensions: { length: 238, width: 6 },
      rotationDeg: 0,
      color: '#D97706',
      locked: false,
      visible: true,
    },
  ];

  // Open loading gates matching the walkable hangar shell
  const openings: WallOpening[] = [
    { id: 'mop_south_1', label: 'بوابة الشحن الجنوبية 1 (ساحة التبريد والشمس)', type: 'loading_bay', wall: 'south', offsetM: 75, widthM: 9, heightM: 6, sillHeightM: 0 },
    { id: 'mop_south_2', label: 'بوابة الشحن الجنوبية 2 (صالة المبرد)', type: 'loading_bay', wall: 'south', offsetM: 173, widthM: 9, heightM: 6, sillHeightM: 0 },
    { id: 'mop_west_1', label: 'بوابة الاستلام الغربية', type: 'loading_bay', wall: 'west', offsetM: 58, widthM: 8, heightM: 6, sillHeightM: 0 },
    { id: 'mop_east_1', label: 'بوابة التصدير الشرقية', type: 'loading_bay', wall: 'east', offsetM: 59, widthM: 8, heightM: 6, sillHeightM: 0 },
    { id: 'mop_north_1', label: 'المدخل الإداري الشمالي', type: 'main_entrance', wall: 'north', offsetM: 118, widthM: 8, heightM: 5.5, sillHeightM: 0 },
  ];

  return {
    schemaVersion: '1.0.0',
    id: 'proj_mega_factory_ref',
    name: 'المصنع الاسترشادي المتكامل (247م × 151م)',
    factoryName: 'مجمع تصنيع الأجهزة المنزلية — هنجر رئيسي + ساحة المرافق',
    industryType: 'Home Appliances Mega-Factory (Injection, Epoxy, Presses, Microwave & Air Cooler)',
    description:
      'مشروع استرشادي كامل لمصنع ضخم بأبعاد 247م × 151م × 11م يضم صالة الحقن (1400T–90T)، فرن وخط الإيبوكسي، المكابس والتنايات والبناطات، خطوط تجميع الميكروويف والمبرد الصحراوي، مباني إدارية 3 أدوار قابلة للصعود بالتجول، وساحة خارجية مشمسة بأبراج التبريد والتشيلرات والضواغط.',
    createdAt: now,
    updatedAt: now,
    factory: {
      name: 'Main Mega Hangar (247m × 151m)',
      lengthM: L,
      widthM: W,
      heightM: H,
      unit: 'm',
      gridSizeM: 5,
      snapToGrid: true,
      columns,
      openings,
      zones,
    },
    productionLines: [
      {
        id: 'line_air_cooler',
        name: 'خطوط المبرد الصحراوي (6 Lines)',
        type: 'parallel',
        totalLengthM: 56,
        totalWidthM: 40,
        conveyorHeightM: 0.9,
        conveyorSpeedMps: 0.1,
        direction: 'forward',
        targetCapacityPerShift: 800,
        workstationCount: 18,
        workerCount: 8,
        inputPoint: { x: 166, y: 0, z: 109 },
        outputPoint: { x: 222, y: 0, z: 144 },
        productId: 'prod_mega_appliance',
      },
      {
        id: 'line_microwave',
        name: 'خطوط الميكروويف (Lines 1 & 2)',
        type: 'parallel',
        totalLengthM: 54,
        totalWidthM: 14,
        conveyorHeightM: 0.9,
        conveyorSpeedMps: 0.12,
        direction: 'forward',
        targetCapacityPerShift: 600,
        workstationCount: 8,
        workerCount: 2,
        inputPoint: { x: 165, y: 0, z: 21 },
        outputPoint: { x: 219, y: 0, z: 29 },
        productId: 'prod_mega_appliance',
      },
      {
        id: 'line_epoxy',
        name: 'خط وفرن الإيبوكسي (Epoxy Line)',
        type: 'straight',
        totalLengthM: 42,
        totalWidthM: 14,
        conveyorHeightM: 1.1,
        conveyorSpeedMps: 0.08,
        direction: 'forward',
        targetCapacityPerShift: 700,
        workstationCount: 4,
        workerCount: 2,
        inputPoint: { x: 9, y: 0, z: 22.5 },
        outputPoint: { x: 51, y: 0, z: 22.5 },
        productId: 'prod_mega_appliance',
      },
    ],
    layoutObjects,
    products: [
      {
        id: 'prod_mega_appliance',
        code: 'APPL-MEGA-01',
        name: 'وحدة جهاز منزلي (مبرد صحراوي / ميكروويف)',
        category: 'Home Appliances',
        dimensions: { length: 0.78, width: 0.52, height: 1.05 },
        weightKg: 26,
        color: '#E2E8F0',
        targetQuantity: 600,
        routeStageIds: stages.map((s) => s.id),
        entryStageIds: [stages[0].id],
        routingMode: 'manual',
        modelShape: 'air_cooler',
      },
    ],
    stages,
    routes: [
      {
        id: 'route_mega_main',
        name: 'مسار التصنيع والتجميع الرئيسي بالمصنع',
        productId: 'prod_mega_appliance',
        stageIds: stages.map((s) => s.id),
      },
    ],
    workers,
    simulationConfig: {
      durationSec: 28800,
      arrivalIntervalSec: 45,
      maxPlannedUnits: 600,
      speedMultiplier: 30,
      enableBreakdowns: false,
      randomSeed: 247151,
      shifts: [
        {
          id: 'mshift_day',
          name: 'الوردية الصباحية (08:00 - 16:00)',
          startSec: 0,
          durationSec: 28800,
          breaks: [
            {
              id: 'mbrk_mid',
              name: 'راحة منتصف الوردية (30 دقيقة)',
              startSec: 14400,
              durationSec: 1800,
            },
          ],
        },
      ],
    },
    scenarios: [
      {
        id: 'mscen_base',
        name: 'التشغيل القياسي للمصنع المتكامل',
        description: 'إعداد المصنع الاسترشادي بكامل خطوط الحقن والإيبوكسي والمكابس والتجميع.',
        createdAt: now,
        isBaseline: true,
        overrides: {
          workerCount: workers.length,
          processingTimeScale: 1.0,
          conveyorSpeedMps: 0.1,
          shiftDurationSec: 28800,
          enableBreakdowns: false,
          targetProduction: 600,
        },
      },
    ],
  };
}
