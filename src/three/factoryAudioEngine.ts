import { LayoutObject } from '../types/project';

/**
 * Procedural Web Audio API Industrial Factory Soundscape Engine.
 * 100% self-contained (zero external audio files) — synthesizes realistic:
 * - Factory floor ambient hum & ventilation
 * - Pneumatic air screwdriver / impact wrench (مفك هواء)
 * - Diesel forklift / Clark horn & reversing beep (كلاكس كلارك ديزل)
 * - Heavy hydraulic press stamp & pneumatic exhaust (مكبس)
 * - Spot welder electric arc crackle & transformer buzz (ماكينة لحام)
 * - Engineer concrete footsteps, laser meter beep, stopwatch click, and grab/drop foley
 */
export class FactoryAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientOsc: OscillatorNode | null = null;
  private ambientNoise: AudioBufferSourceNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = false;
  private nextEventCooldown = 1.8;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private reverseBeepAccum = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.42;
      this.masterGain.connect(this.ctx.destination);

      // Pre-generate 2 seconds of reusable white noise buffer
      const sampleRate = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sampleRate * 2, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public start(): void {
    this.enabled = true;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    if (this.ambientGain) return; // already running

    const ambGain = ctx.createGain();
    ambGain.gain.value = 0.14;
    ambGain.connect(this.masterGain);
    this.ambientGain = ambGain;

    // Subtle 58 Hz factory ventilation / motor floor drone
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 58;
    const oscFilter = ctx.createBiquadFilter();
    oscFilter.type = 'lowpass';
    oscFilter.frequency.value = 140;
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.28;
    osc.connect(oscFilter).connect(oscGain).connect(ambGain);
    osc.start();
    this.ambientOsc = osc;

    // Soft filtered industrial air / ventilation ambience
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      noise.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 320;
      filter.Q.value = 0.7;
      const nGain = ctx.createGain();
      nGain.gain.value = 0.22;
      noise.connect(filter).connect(nGain).connect(ambGain);
      noise.start();
      this.ambientNoise = noise;
    }
  }

  private stopVehicleEngine(): void {
    try {
      this.engineOsc?.stop();
      this.engineOsc?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.engineGain?.disconnect();
      this.engineFilter?.disconnect();
    } catch {
      // ignore
    }
    this.engineOsc = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.reverseBeepAccum = 0;
  }

  /** Continuous RPM-reactive diesel engine rumble + reversing backup beeper for Forklift & Semi-Trailer */
  public updateVehicleEngine(active: boolean, speedAbsMps: number, isTruck: boolean, isReversing: boolean, dt: number): void {
    if (!active || !this.enabled) {
      if (this.engineOsc) this.stopVehicleEngine();
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    if (!this.engineOsc) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      const g = ctx.createGain();
      g.gain.value = 0.14;
      osc.connect(filt).connect(g).connect(this.masterGain);
      osc.start();
      this.engineOsc = osc;
      this.engineFilter = filt;
      this.engineGain = g;
    }
    const baseFreq = isTruck ? 34 : 46;
    const revFactor = Math.min(1.6, speedAbsMps / (isTruck ? 8.0 : 5.0));
    const targetFreq = baseFreq + revFactor * (isTruck ? 38 : 54);
    this.engineOsc.frequency.setTargetAtTime(targetFreq, ctx.currentTime, 0.08);
    if (this.engineFilter) {
      this.engineFilter.frequency.setTargetAtTime(110 + revFactor * 160, ctx.currentTime, 0.08);
    }
    if (this.engineGain) {
      this.engineGain.gain.setTargetAtTime(0.11 + revFactor * 0.09, ctx.currentTime, 0.08);
    }

    if (isReversing) {
      this.reverseBeepAccum += dt;
      if (this.reverseBeepAccum >= 0.72) {
        this.reverseBeepAccum = 0;
        const now = ctx.currentTime;
        const beep = ctx.createOscillator();
        beep.type = 'square';
        beep.frequency.value = isTruck ? 1180 : 1420;
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.001, now);
        bg.gain.linearRampToValueAtTime(0.09, now + 0.015);
        bg.gain.setValueAtTime(0.08, now + 0.2);
        bg.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        beep.connect(bg).connect(this.masterGain);
        beep.start(now);
        beep.stop(now + 0.26);
      }
    } else {
      this.reverseBeepAccum = 0.5;
    }
  }

  /** Deep dual-tone heavy semi-trailer air horn (كلاكس تريلا هواء) */
  public playTruckAirHorn(volume = 0.7): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const vol = Math.max(0.05, Math.min(1, volume));
    [185, 233].forEach((freq) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = 640;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.26 * vol, now + 0.04);
      g.gain.setValueAtTime(0.24 * vol, now + 0.62);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.74);
      osc.connect(filt).connect(g).connect(this.masterGain!);
      osc.start(now);
      osc.stop(now + 0.76);
    });
  }

  public stop(): void {
    this.enabled = false;
    this.stopVehicleEngine();
    try {
      this.ambientOsc?.stop();
      this.ambientOsc?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.ambientNoise?.stop();
      this.ambientNoise?.disconnect();
    } catch {
      // ignore
    }
    this.ambientGain?.disconnect();
    this.ambientOsc = null;
    this.ambientNoise = null;
    this.ambientGain = null;
  }

  public dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }
  }

  /** Pneumatic impact wrench / air screwdriver (مفك هواء) */
  public playAirScrewdriver(volume = 0.65): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const vol = Math.max(0.05, Math.min(1, volume));

    // Rapid ratcheting metallic impacts
    for (let i = 0; i < 6; i++) {
      const t = now + i * 0.048;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(920 + i * 35, t);
      osc.frequency.exponentialRampToValueAtTime(280, t + 0.036);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22 * vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
      osc.connect(g).connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.042);
    }

    // High-pressure compressed-air exhaust hiss
    const hiss = ctx.createBufferSource();
    hiss.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'highpass';
    bp.frequency.value = 2600;
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.001, now);
    hg.gain.linearRampToValueAtTime(0.22 * vol, now + 0.05);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    hiss.connect(bp).connect(hg).connect(this.masterGain);
    hiss.start(now);
    hiss.stop(now + 0.44);
  }

  /** Heavy hydraulic / mechanical press stamp + exhaust puff (صوت مكبس) */
  public playHydraulicPress(volume = 0.75): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const vol = Math.max(0.05, Math.min(1, volume));

    // Heavy low punch impact
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.24);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.75 * vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.34);

    // Metallic stamp clang
    const clang = ctx.createOscillator();
    clang.type = 'sawtooth';
    clang.frequency.setValueAtTime(420, now);
    clang.frequency.exponentialRampToValueAtTime(160, now + 0.12);
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.22 * vol, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    clang.connect(cg).connect(this.masterGain);
    clang.start(now);
    clang.stop(now + 0.16);

    // Hydraulic release hiss right after impact
    const hiss = ctx.createBufferSource();
    hiss.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.001, now + 0.16);
    hg.gain.linearRampToValueAtTime(0.18 * vol, now + 0.22);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
    hiss.connect(bp).connect(hg).connect(this.masterGain);
    hiss.start(now + 0.15);
    hiss.stop(now + 0.58);
  }

  /** Diesel Forklift / Clark dual-tone horn + optional backup beep (كلاكس كلارك ديزل) */
  public playForkliftHorn(volume = 0.6): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const vol = Math.max(0.05, Math.min(1, volume));

    const playBlast = (start: number, dur: number) => {
      [392, 494].forEach((freq) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.value = 900;
        filt.Q.value = 1.4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(0.24 * vol, start + 0.02);
        g.gain.setValueAtTime(0.22 * vol, start + dur - 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(filt).connect(g).connect(this.masterGain!);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      });
    };

    // Classic double-honk warning
    playBlast(now, 0.2);
    playBlast(now + 0.28, 0.26);
  }

  /** Spot welder electric arc crackle & buzz (ماكينة لحام) */
  public playSpotWelder(volume = 0.55): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const vol = Math.max(0.05, Math.min(1, volume));

    // 100 Hz welding transformer hum
    const hum = ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 100;
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.2 * vol, now);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    hum.connect(hg).connect(this.masterGain);
    hum.start(now);
    hum.stop(now + 0.38);

    // Arc sizzle crackle
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3200;
    bp.Q.value = 1.5;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.28 * vol, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    noise.connect(bp).connect(ng).connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.36);
  }

  /** Soft safety boot footstep on concrete floor */
  public playFootstep(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95 + Math.random() * 22, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.065);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  /** Crisp laser distance meter beep */
  public playLaserBeep(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 2350;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /** Crisp stopwatch lap / start-stop click */
  public playStopwatchClick(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1600, now);
    osc.frequency.exponentialRampToValueAtTime(600, now + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /** Tactile grab / release component foley */
  public playGrabSound(grabbing: boolean): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(grabbing ? 240 : 340, now);
    osc.frequency.exponentialRampToValueAtTime(grabbing ? 420 : 140, now + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.25, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  /**
   * Called each frame in Walk Mode: triggers realistic spatialized industrial sounds
   * weighted by proximity to real machines/forklifts in the factory layout.
   */
  public tickAmbient(deltaSec: number, playerX: number, playerZ: number, objects: LayoutObject[]): void {
    if (!this.enabled) return;
    this.nextEventCooldown -= deltaSec;
    if (this.nextEventCooldown > 0) return;

    this.nextEventCooldown = 2.6 + Math.random() * 4.2;

    if (objects.length === 0) {
      this.playAirScrewdriver(0.35);
      return;
    }

    // Pick a nearby sound-making machine or random floor event
    const candidates = objects.filter((o) => o.kind !== 'storage' && o.kind !== 'buffer');
    const chosen = candidates.length > 0 ? candidates[Math.floor(Math.random() * candidates.length)] : objects[0];
    const dist = Math.hypot(chosen.geometry.position.x - playerX, chosen.geometry.position.z - playerZ);
    const proximityVol = Math.max(0.18, Math.min(0.85, 1 - dist / 28));
    const lower = `${chosen.name} ${chosen.category}`.toLowerCase();

    if (/forklift|clark|vehicle|agv|كلارك|رافع/i.test(lower) || Math.random() < 0.14) {
      this.playForkliftHorn(proximityVol * 0.72);
    } else if (/press|stamp|bend|مكبس|تناي/i.test(lower)) {
      this.playHydraulicPress(proximityVol);
    } else if (/weld|لحام/i.test(lower)) {
      this.playSpotWelder(proximityVol);
    } else {
      // Assembly / workstation / CNC -> pneumatic air screwdriver or press
      if (Math.random() < 0.65) {
        this.playAirScrewdriver(proximityVol);
      } else {
        this.playHydraulicPress(proximityVol * 0.65);
      }
    }
  }
}
