import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { OneEuroFilter } from './OneEuroFilter';
import type {
  CalibrationProfile,
  CameraFacing,
  LandmarkPoint,
  PoseState,
  Stance,
} from '../types/game';

const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

// Key MediaPipe landmark indices
export const LM = {
  NOSE: 0,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
} as const;

export function createEmptyPoseState(): PoseState {
  return {
    detected: false,
    demoMode: false,
    landmarks: [],
    leanX: 0,
    stance: 'standing',
    jumpHeight: 0,
    duckAmount: 0,
    armsSpread: false,
    cursor: { active: false, x: 0.5, y: 0.5, hand: 'none' },
    pauseGestureActive: false,
    leftHand: { x: -0.4, y: 0.5, visible: false },
    rightHand: { x: 0.4, y: 0.5, visible: false },
    trackingFps: 0,
  };
}

/**
 * Generates a realistic 33-landmark skeleton for Demo / Keyboard testing mode
 * when no webcam is attached or user clicks "Demo-Modus".
 */
function buildDemoLandmarks(
  leanX: number,
  stance: Stance,
  handX: number,
  handY: number,
  t: number
): LandmarkPoint[] {
  const pts: LandmarkPoint[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  }));

  const cx = 0.5 + leanX * 0.16;
  const jumpOffset = stance === 'jumping' ? -0.14 : 0;
  const duckOffset = stance === 'ducking' ? 0.16 : 0;
  const bob = Math.sin(t * 4.5) * 0.008;

  const headY = 0.2 + jumpOffset + duckOffset + bob;
  const shoulderY = 0.32 + jumpOffset + duckOffset * 0.95 + bob;
  const hipY = 0.55 + jumpOffset + duckOffset * 0.55 + bob;
  const kneeY = 0.72 + jumpOffset * 0.8 + duckOffset * 0.15;
  const ankleY = 0.89 + jumpOffset * 0.75;

  pts[LM.NOSE] = { x: cx + leanX * 0.02, y: headY, z: -0.05, visibility: 1 };
  pts[LM.LEFT_SHOULDER] = { x: cx - 0.08, y: shoulderY, z: 0, visibility: 1 };
  pts[LM.RIGHT_SHOULDER] = { x: cx + 0.08, y: shoulderY, z: 0, visibility: 1 };

  const armSpread = stance === 'jumping' ? 0.14 : 0.06;
  pts[LM.LEFT_ELBOW] = {
    x: cx - 0.14 - armSpread * 0.5,
    y: shoulderY + 0.1,
    z: -0.02,
    visibility: 1,
  };
  pts[LM.LEFT_WRIST] = {
    x: cx - 0.18 - armSpread,
    y: stance === 'jumping' ? shoulderY - 0.06 : shoulderY + 0.17,
    z: -0.04,
    visibility: 1,
  };

  // Right hand tracks mouse cursor in demo mode
  pts[LM.RIGHT_ELBOW] = {
    x: (cx + 0.08 + handX) * 0.5,
    y: (shoulderY + handY) * 0.5 + 0.04,
    z: -0.03,
    visibility: 1,
  };
  pts[LM.RIGHT_WRIST] = {
    x: handX,
    y: handY,
    z: -0.06,
    visibility: 1,
  };

  pts[LM.LEFT_HIP] = { x: cx - 0.055, y: hipY, z: 0, visibility: 1 };
  pts[LM.RIGHT_HIP] = { x: cx + 0.055, y: hipY, z: 0, visibility: 1 };

  pts[LM.LEFT_KNEE] = {
    x: cx - 0.065 - (stance === 'ducking' ? 0.03 : 0),
    y: kneeY,
    z: stance === 'ducking' ? -0.08 : 0,
    visibility: 1,
  };
  pts[LM.RIGHT_KNEE] = {
    x: cx + 0.065 + (stance === 'ducking' ? 0.03 : 0),
    y: kneeY,
    z: stance === 'ducking' ? -0.08 : 0,
    visibility: 1,
  };

  pts[LM.LEFT_ANKLE] = { x: cx - 0.065, y: ankleY, z: 0, visibility: 1 };
  pts[LM.RIGHT_ANKLE] = { x: cx + 0.065, y: ankleY, z: 0, visibility: 1 };

  return pts;
}

export class PoseEngine {
  private landmarker: PoseLandmarker | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private lastVideoTime = -1;
  private lastInferenceMs = 0;
  private minInferenceIntervalMs = 33; // ~30 Hz tracking keeps 60 FPS 3D smooth on mobile

  private facing: CameraFacing = 'user';
  private demoMode = false;
  private calibration: CalibrationProfile | null = null;
  private state: PoseState = createEmptyPoseState();
  private listeners = new Set<(state: PoseState) => void>();

  // Filters for butter-smooth responsive output
  private leanFilter = new OneEuroFilter(2.2, 0.12);
  private cursorXFilter = new OneEuroFilter(2.0, 0.18);
  private cursorYFilter = new OneEuroFilter(2.0, 0.18);
  private hipYFilter = new OneEuroFilter(2.5, 0.15);
  private shoulderYFilter = new OneEuroFilter(2.5, 0.15);

  // Tracking FPS counter
  private fpsFrames = 0;
  private fpsLastCheck = performance.now();

  // Demo keyboard/mouse & Touch swipe controls
  private demoKeys = new Set<string>();
  private demoMouse = { x: 0.65, y: 0.4 };
  private demoJumpUntil = 0;
  private touchDuckUntil = 0;
  private touchLane: -1 | 0 | 1 = 0; // -1 = left, 0 = center, +1 = right
  private touchOverrideUntil = 0;
  private touchStartX = 0;
  private touchStartY = 0;
  private touchStartTime = 0;
  private touchTracking = false;
  private touchHandledSwipe = false;
  private touchListenersAttached = false;

  public onUpdate(cb: (state: PoseState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  public getState(): PoseState {
    return this.state;
  }

  public getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  public getFacing(): CameraFacing {
    return this.facing;
  }

  public isDemoMode(): boolean {
    return this.demoMode;
  }

  public getCalibration(): CalibrationProfile | null {
    return this.calibration;
  }

  public async initModel(onProgress?: (msg: string) => void): Promise<void> {
    if (this.landmarker) return;
    onProgress?.('Lade KI-Bewegungstracking (MediaPipe)...');
    const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
    try {
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: POSE_MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
    } catch {
      // Fallback to CPU if WebGL delegate fails on certain mobile browsers
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: POSE_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
    }
  }

  public async startCamera(
    facing: CameraFacing = 'user',
    onProgress?: (msg: string) => void
  ): Promise<void> {
    this.demoMode = false;
    this.facing = facing;
    this.stopCameraStream();

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        'Kamera-API nicht verfügbar. Auf iPad/iPhone ist eine HTTPS-Verbindung erforderlich.'
      );
    }

    onProgress?.('Aktiviere Kamera...');
    const constraints: MediaStreamConstraints = {
      audio: false,
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 640 },
        height: { ideal: 360 },
        frameRate: { ideal: 30, max: 30 },
      },
    };

    this.stream = await navigator.mediaDevices.getUserMedia(constraints);

    if (!this.video) {
      this.video = document.createElement('video');
      this.video.playsInline = true;
      this.video.muted = true;
      this.video.autoplay = true;
      this.video.setAttribute('playsinline', 'true');
      this.video.setAttribute('webkit-playsinline', 'true');
    }

    this.video.srcObject = this.stream;
    await this.video.play();

    await this.initModel(onProgress);
    this.resetFilters();
    this.attachTouchListeners();
    this.startLoop();
  }

  public startDemoMode(): void {
    this.stopCameraStream();
    this.demoMode = true;
    this.touchLane = 0;
    this.calibration = {
      standingShoulderY: 0.32,
      standingHipY: 0.55,
      standingAnkleY: 0.89,
      torsoHeight: 0.23,
      centerX: 0.5,
      calibratedAt: Date.now(),
    };
    this.attachDemoListeners();
    this.attachTouchListeners();
    this.startLoop();
  }

  public async switchCamera(): Promise<void> {
    if (this.demoMode) return;
    const next: CameraFacing = this.facing === 'user' ? 'environment' : 'user';
    await this.startCamera(next);
  }

  /**
   * Captures current standing posture as baseline for ducking / jumping / leaning.
   */
  public calibrateFromCurrentPose(): CalibrationProfile | null {
    if (this.demoMode) {
      this.calibration = {
        standingShoulderY: 0.32,
        standingHipY: 0.55,
        standingAnkleY: 0.89,
        torsoHeight: 0.23,
        centerX: 0.5,
        calibratedAt: Date.now(),
      };
      return this.calibration;
    }

    const lm = this.state.landmarks;
    if (lm.length < 29) return null;

    const lSh = lm[LM.LEFT_SHOULDER];
    const rSh = lm[LM.RIGHT_SHOULDER];
    const lHip = lm[LM.LEFT_HIP];
    const rHip = lm[LM.RIGHT_HIP];
    const lAnk = lm[LM.LEFT_ANKLE];
    const rAnk = lm[LM.RIGHT_ANKLE];

    const shoulderY = (lSh.y + rSh.y) * 0.5;
    const hipY = (lHip.y + rHip.y) * 0.5;
    const ankleY =
      lAnk.visibility > 0.3 && rAnk.visibility > 0.3
        ? (lAnk.y + rAnk.y) * 0.5
        : Math.min(0.95, hipY + (hipY - shoulderY) * 1.45);
    const centerX = (lHip.x + rHip.x + lSh.x + rSh.x) * 0.25;
    const torsoHeight = Math.max(0.12, hipY - shoulderY);

    this.calibration = {
      standingShoulderY: shoulderY,
      standingHipY: hipY,
      standingAnkleY: ankleY,
      torsoHeight,
      centerX,
      calibratedAt: Date.now(),
    };
    return this.calibration;
  }

  private resetFilters(): void {
    this.leanFilter.reset();
    this.cursorXFilter.reset();
    this.cursorYFilter.reset();
    this.hipYFilter.reset();
    this.shoulderYFilter.reset();
  }

  private startLoop(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    const tick = (now: number) => {
      if (this.demoMode) {
        this.updateDemoPose(now);
      } else {
        this.updateCameraPose(now);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private updateCameraPose(now: number): void {
    if (
      !this.video ||
      !this.landmarker ||
      this.video.readyState < 2 ||
      now - this.lastInferenceMs < this.minInferenceIntervalMs
    ) {
      return;
    }

    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;
    this.lastInferenceMs = now;

    const result = this.landmarker.detectForVideo(this.video, now);
    this.fpsFrames++;
    if (now - this.fpsLastCheck >= 1000) {
      this.state.trackingFps = Math.round(
        (this.fpsFrames * 1000) / (now - this.fpsLastCheck)
      );
      this.fpsFrames = 0;
      this.fpsLastCheck = now;
    }

    const raw = result.landmarks?.[0];
    if (!raw || raw.length < 29) {
      this.state = {
        ...this.state,
        detected: false,
        cursor: { ...this.state.cursor, active: false },
      };
      this.emit();
      return;
    }

    // Mirror X when using front camera so movement matches TV mirror view
    const mirror = this.facing === 'user';
    const landmarks: LandmarkPoint[] = raw.map((p) => ({
      x: mirror ? 1 - p.x : p.x,
      y: p.y,
      z: p.z,
      visibility: p.visibility ?? 0.9,
    }));

    this.processLandmarks(landmarks, now);
  }

  private updateDemoPose(now: number): void {
    let targetLean = this.touchLane * 0.92;
    if (this.demoKeys.has('ArrowLeft') || this.demoKeys.has('KeyA')) {
      targetLean = -0.92;
      this.touchLane = 0;
    } else if (this.demoKeys.has('ArrowRight') || this.demoKeys.has('KeyD')) {
      targetLean = 0.92;
      this.touchLane = 0;
    }

    let stance: Stance = 'standing';
    if (
      now < this.touchDuckUntil ||
      this.demoKeys.has('ArrowDown') ||
      this.demoKeys.has('KeyS') ||
      this.demoKeys.has('ControlLeft')
    ) {
      stance = 'ducking';
    } else if (
      now < this.demoJumpUntil ||
      this.demoKeys.has('ArrowUp') ||
      this.demoKeys.has('KeyW') ||
      this.demoKeys.has('Space')
    ) {
      stance = 'jumping';
    }

    const smoothedLean = this.leanFilter.filter(targetLean, now);
    const landmarks = buildDemoLandmarks(
      smoothedLean,
      stance,
      this.demoMouse.x,
      this.demoMouse.y,
      now / 1000
    );

    this.state = {
      detected: true,
      demoMode: true,
      landmarks,
      leanX: smoothedLean,
      stance,
      jumpHeight: stance === 'jumping' ? 1 : 0,
      duckAmount: stance === 'ducking' ? 1 : 0,
      armsSpread: stance === 'jumping',
      cursor: {
        active: !this.touchTracking && now > this.touchOverrideUntil,
        x: this.demoMouse.x,
        y: this.demoMouse.y,
        hand: 'right',
      },
      pauseGestureActive: this.demoKeys.has('KeyP'),
      leftHand: {
        x: (landmarks[LM.LEFT_WRIST].x - 0.5) * 2,
        y: 1 - landmarks[LM.LEFT_WRIST].y,
        visible: true,
      },
      rightHand: {
        x: (landmarks[LM.RIGHT_WRIST].x - 0.5) * 2,
        y: 1 - landmarks[LM.RIGHT_WRIST].y,
        visible: true,
      },
      trackingFps: 60,
    };

    this.emit();
  }

  private processLandmarks(lm: LandmarkPoint[], now: number): void {
    const lSh = lm[LM.LEFT_SHOULDER];
    const rSh = lm[LM.RIGHT_SHOULDER];
    const lHip = lm[LM.LEFT_HIP];
    const rHip = lm[LM.RIGHT_HIP];
    const lWri = lm[LM.LEFT_WRIST];
    const rWri = lm[LM.RIGHT_WRIST];

    const shoulderY = this.shoulderYFilter.filter((lSh.y + rSh.y) * 0.5, now);
    const hipY = this.hipYFilter.filter((lHip.y + rHip.y) * 0.5, now);
    const bodyCenterX = (lSh.x + rSh.x + lHip.x + rHip.x) * 0.25;
    const torsoTilt = (lSh.x + rSh.x) * 0.5 - (lHip.x + rHip.x) * 0.5;

    // Auto-bootstrap calibration if not yet explicitly calibrated
    const cal = this.calibration ?? {
      standingShoulderY: 0.32,
      standingHipY: 0.56,
      standingAnkleY: 0.88,
      torsoHeight: Math.max(0.14, hipY - shoulderY),
      centerX: 0.5,
      calibratedAt: 0,
    };

    // Lateral movement: combine stepping left/right + upper-body leaning
    const rawLean =
      ((bodyCenterX - cal.centerX) / Math.max(0.14, cal.torsoHeight * 0.85)) * 1.15 +
      torsoTilt * 3.0;
    const clampedLean = Math.max(-1, Math.min(1, rawLean));
    const leanX = this.leanFilter.filter(clampedLean, now);

    // Vertical stance detection relative to calibrated standing posture
    const shoulderDelta = shoulderY - cal.standingShoulderY; // positive = lower (ducking), negative = higher (jumping)
    const hipDelta = hipY - cal.standingHipY;

    const duckThreshold = cal.torsoHeight * 0.38;
    const jumpThreshold = -cal.torsoHeight * 0.26;

    let stance: Stance = 'standing';
    let duckAmount = 0;
    let jumpHeight = 0;

    if (shoulderDelta > duckThreshold) {
      stance = 'ducking';
      duckAmount = Math.min(1, (shoulderDelta - duckThreshold) / (cal.torsoHeight * 0.45) + 0.35);
    } else if (hipDelta < jumpThreshold || shoulderDelta < jumpThreshold * 1.1) {
      stance = 'jumping';
      jumpHeight = Math.min(1, (-Math.min(hipDelta, shoulderDelta) - Math.abs(jumpThreshold)) / (cal.torsoHeight * 0.35) + 0.45);
    }

    // Arms spread check (both wrists wide outside shoulders)
    const shoulderWidth = Math.max(0.08, Math.abs(rSh.x - lSh.x));
    const wristSpan = Math.abs(rWri.x - lWri.x);
    const armsSpread = wristSpan > shoulderWidth * 2.3;

    // Menu hand cursor: pick whichever hand is raised higher (above hip level)
    const leftRaised = lWri.visibility > 0.35 && lWri.y < hipY + 0.05;
    const rightRaised = rWri.visibility > 0.35 && rWri.y < hipY + 0.05;

    let cursorActive = false;
    let cursorHand: 'left' | 'right' | 'none' = 'none';
    let targetCurX = this.state.cursor.x;
    let targetCurY = this.state.cursor.y;

    if (leftRaised || rightRaised) {
      cursorActive = true;
      const useRight =
        rightRaised && (!leftRaised || rWri.y <= lWri.y);
      const chosen = useRight ? rWri : lWri;
      cursorHand = useRight ? 'right' : 'left';
      // Expand hand box to full screen comfortably so player doesn't have to over-reach
      targetCurX = Math.max(0.02, Math.min(0.98, (chosen.x - 0.14) / 0.72));
      targetCurY = Math.max(0.02, Math.min(0.98, (chosen.y - 0.12) / 0.62));
    }

    const curX = this.cursorXFilter.filter(targetCurX, now);
    const curY = this.cursorYFilter.filter(targetCurY, now);

    // Kinect-style Pause Gesture: left arm angled down-left at ~45 deg while right arm relaxed
    const pauseGestureActive =
      lWri.visibility > 0.5 &&
      lWri.x < lSh.x - shoulderWidth * 1.15 &&
      lWri.y > lSh.y + 0.05 &&
      lWri.y < hipY + 0.12 &&
      (!rightRaised || rWri.y > hipY - 0.02);

    // Allow touch swipe override even while camera mode is active
    const touchOverrideActive = now < this.touchOverrideUntil;
    const finalLeanX = touchOverrideActive
      ? this.leanFilter.filter(this.touchLane * 0.92, now)
      : leanX;
    let finalStance = stance;
    let finalJumpHeight = jumpHeight;
    let finalDuckAmount = duckAmount;
    if (now < this.touchDuckUntil) {
      finalStance = 'ducking';
      finalDuckAmount = 1;
      finalJumpHeight = 0;
    } else if (now < this.demoJumpUntil) {
      finalStance = 'jumping';
      finalJumpHeight = 1;
      finalDuckAmount = 0;
    }

    this.state = {
      detected: true,
      demoMode: false,
      landmarks: lm,
      leanX: finalLeanX,
      stance: finalStance,
      jumpHeight: finalJumpHeight,
      duckAmount: finalDuckAmount,
      armsSpread,
      cursor: {
        active: cursorActive,
        x: curX,
        y: curY,
        hand: cursorHand,
      },
      pauseGestureActive,
      leftHand: {
        x: (lWri.x - 0.5) * 2,
        y: 1 - lWri.y,
        visible: lWri.visibility > 0.35,
      },
      rightHand: {
        x: (rWri.x - 0.5) * 2,
        y: 1 - rWri.y,
        visible: rWri.visibility > 0.35,
      },
      trackingFps: this.state.trackingFps,
    };

    this.emit();
  }

  private emit(): void {
    for (const cb of this.listeners) {
      cb(this.state);
    }
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    this.demoKeys.add(e.code);
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      this.demoJumpUntil = performance.now() + 480;
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.demoKeys.delete(e.code);
  };

  private handleMouseMove = (e: MouseEvent) => {
    this.demoMouse = {
      x: Math.max(0.02, Math.min(0.98, e.clientX / window.innerWidth)),
      y: Math.max(0.02, Math.min(0.98, e.clientY / window.innerHeight)),
    };
  };

  public triggerSwipe(direction: 'left' | 'right' | 'up' | 'down'): void {
    const now = performance.now();
    this.touchOverrideUntil = now + 2600;

    if (direction === 'left') {
      this.touchLane = Math.max(-1, this.touchLane - 1) as -1 | 0 | 1;
    } else if (direction === 'right') {
      this.touchLane = Math.min(1, this.touchLane + 1) as -1 | 0 | 1;
    } else if (direction === 'up') {
      this.touchDuckUntil = 0;
      this.demoJumpUntil = now + 580;
    } else if (direction === 'down') {
      this.demoJumpUntil = 0;
      this.touchDuckUntil = now + 720;
    }
  }

  public resetTouchLane(): void {
    this.touchLane = 0;
    this.demoJumpUntil = 0;
    this.touchDuckUntil = 0;
  }

  private handleTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, [role="button"]')) return;

    const t = e.touches[0];
    this.touchStartX = t.clientX;
    this.touchStartY = t.clientY;
    this.touchStartTime = performance.now();
    this.touchTracking = true;
    this.touchHandledSwipe = false;
  };

  private handleTouchMove = (e: TouchEvent) => {
    if (!this.touchTracking || this.touchHandledSwipe || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - this.touchStartX;
    const dy = t.clientY - this.touchStartY;
    const threshold = 32;

    if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) return;

    // Trigger immediately during the swipe for zero-latency arcade responsiveness!
    this.touchHandledSwipe = true;
    if (Math.abs(dx) > Math.abs(dy)) {
      this.triggerSwipe(dx > 0 ? 'right' : 'left');
    } else {
      this.triggerSwipe(dy > 0 ? 'down' : 'up');
    }
  };

  private handleTouchEnd = (e: TouchEvent) => {
    if (!this.touchTracking) return;
    if (!this.touchHandledSwipe && e.changedTouches.length > 0) {
      const t = e.changedTouches[0];
      const dx = t.clientX - this.touchStartX;
      const dy = t.clientY - this.touchStartY;
      const elapsed = performance.now() - this.touchStartTime;
      if (elapsed < 450 && (Math.abs(dx) > 22 || Math.abs(dy) > 22)) {
        if (Math.abs(dx) > Math.abs(dy)) {
          this.triggerSwipe(dx > 0 ? 'right' : 'left');
        } else {
          this.triggerSwipe(dy > 0 ? 'down' : 'up');
        }
      }
    }
    this.touchTracking = false;
    this.touchHandledSwipe = false;
  };

  private attachTouchListeners(): void {
    if (this.touchListenersAttached) return;
    this.touchListenersAttached = true;
    window.addEventListener('touchstart', this.handleTouchStart, { passive: true });
    window.addEventListener('touchmove', this.handleTouchMove, { passive: true });
    window.addEventListener('touchend', this.handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', this.handleTouchEnd, { passive: true });
  }

  private detachTouchListeners(): void {
    if (!this.touchListenersAttached) return;
    this.touchListenersAttached = false;
    window.removeEventListener('touchstart', this.handleTouchStart);
    window.removeEventListener('touchmove', this.handleTouchMove);
    window.removeEventListener('touchend', this.handleTouchEnd);
    window.removeEventListener('touchcancel', this.handleTouchEnd);
  }

  private attachDemoListeners(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
  }

  private detachDemoListeners(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
  }

  private stopCameraStream(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
  }

  public destroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.detachDemoListeners();
    this.detachTouchListeners();
    this.stopCameraStream();
    this.landmarker?.close();
    this.landmarker = null;
  }
}

export const poseEngine = new PoseEngine();
