import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { OneEuroFilter } from './OneEuroFilter';
import type {
  BodyPoint,
  CalibrationProfile,
  CameraFacing,
  LandmarkPoint,
  PlayerMode,
  PlayerSlot,
  PoseState,
  Stance,
  SwimState,
  ZoneStatus,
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
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
} as const;

const SLOT_GRACE_MS = 500;
const HANDS_JUMP_COOLDOWN_MS = 450;
const HANDS_JUMP_PULSE_MS = 180;
const HOVER_GRACE_MS = 450;

export const ZONE_BOUNDS = {
  P1_MIN_X: 0.02,
  P1_MAX_X: 0.47,
  P1_IDEAL_X: 0.26,
  P2_MIN_X: 0.53,
  P2_MAX_X: 0.98,
  P2_IDEAL_X: 0.74,
  CENTER_SPLIT_X: 0.5,
} as const;

export interface PoseZoneMemory {
  lastCentroidX: number | null;
  lastCentroidY: number | null;
  lastSeenMs: number;
}

/**
 * Pure pair-aware 2P / 1P tracker:
 * - In 2P mode with >= 2 candidates: picks the two strongest candidates and sorts by X ascending
 *   so left is ALWAYS P1 (slot 0) and right is ALWAYS P2 (slot 1) — even when both stand close
 *   together or hold hands on one side of x = 0.50! Only falls back to centroid memory if nearly
 *   overlapping (< 0.04 X apart).
 * - In 2P mode with 1 candidate: hard half-screen partition (cx < 0.50 -> slot 0, cx >= 0.50 -> slot 1)
 *   so a missing partner NEVER hijacks the active player's slot.
 */
export function assignCandidatesByZone<
  T extends { cx: number; cy: number; score?: number },
>(
  candidates: T[],
  playerMode: PlayerMode,
  memories: [PoseZoneMemory, PoseZoneMemory],
  now: number,
  graceMs = SLOT_GRACE_MS
): [T | null, T | null] {
  const out: [T | null, T | null] = [null, null];
  if (candidates.length === 0) return out;

  const distToMem = (
    cand: T,
    mem: PoseZoneMemory,
    fallbackX: number,
    fallbackY = 0.45
  ): number => {
    const active =
      mem.lastCentroidX !== null &&
      mem.lastCentroidY !== null &&
      now - mem.lastSeenMs <= graceMs;
    const rx = active ? (mem.lastCentroidX as number) : fallbackX;
    const ry = active ? (mem.lastCentroidY as number) : fallbackY;
    return Math.hypot(cand.cx - rx, (cand.cy - ry) * 0.7);
  };

  if (playerMode === 1) {
    let best = candidates[0];
    let bestScore = Infinity;
    for (const cand of candidates) {
      const score = distToMem(cand, memories[0], 0.5);
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    out[0] = best;
    return out;
  }

  // 2P mode with >= 2 people detected: left person is ALWAYS P1, right person is ALWAYS P2
  if (candidates.length >= 2) {
    const topTwo =
      candidates.length > 2
        ? [...candidates]
            .sort((a, b) => (b.score ?? 1) - (a.score ?? 1))
            .slice(0, 2)
        : [...candidates];
    topTwo.sort((a, b) => a.cx - b.cx);
    const leftCand = topTwo[0];
    const rightCand = topTwo[1];

    if (Math.abs(rightCand.cx - leftCand.cx) < 0.04) {
      const s0Active =
        memories[0].lastCentroidX !== null &&
        now - memories[0].lastSeenMs <= graceMs;
      const s1Active =
        memories[1].lastCentroidX !== null &&
        now - memories[1].lastSeenMs <= graceMs;
      if (s0Active || s1Active) {
        const directCost =
          distToMem(leftCand, memories[0], ZONE_BOUNDS.P1_IDEAL_X) +
          distToMem(rightCand, memories[1], ZONE_BOUNDS.P2_IDEAL_X);
        const swappedCost =
          distToMem(rightCand, memories[0], ZONE_BOUNDS.P1_IDEAL_X) +
          distToMem(leftCand, memories[1], ZONE_BOUNDS.P2_IDEAL_X) +
          0.02;
        if (swappedCost < directCost) {
          out[0] = rightCand;
          out[1] = leftCand;
          return out;
        }
      }
    }

    out[0] = leftCand;
    out[1] = rightCand;
    return out;
  }

  // 2P mode with 1 person detected: strict half-screen partition at x = 0.50
  const solo = candidates[0];
  if (solo.cx < ZONE_BOUNDS.CENTER_SPLIT_X) {
    out[0] = solo;
  } else {
    out[1] = solo;
  }

  return out;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function createEmptyPoseState(playerIndex: PlayerSlot = 0): PoseState {
  return {
    playerIndex,
    detected: false,
    demoMode: false,
    landmarks: [],
    leanX: 0,
    stance: 'standing',
    jumpHeight: 0,
    duckAmount: 0,
    armsSpread: false,
    handsRaised: false,
    handsRaisedJump: false,
    cursor: { active: false, x: 0.5, y: 0.5, hand: 'none' },
    cursorSynced: false,
    cursorAnchor: null,
    pauseGestureActive: false,
    head: { x: 0, y: 0.8, visible: false },
    leftHand: { x: -0.4, y: 0.5, visible: false },
    rightHand: { x: 0.4, y: 0.5, visible: false },
    leftFoot: { x: -0.2, y: 0.1, visible: false },
    rightFoot: { x: 0.2, y: 0.1, visible: false },
    depthZ: 0,
    flapImpulse: 0,
    hoverSpread: false,
    swimThrustZ: 0,
    swimLiftY: 0,
    swimState: 'sinking',
    zoneStatus: 'missing',
    zoneMessage: undefined,
    trackingFps: 0,
  };
}

interface DemoSkeletonOptions {
  leanX: number;
  stance: Stance;
  handX: number;
  handY: number;
  handsRaised: boolean;
  hoverSpread: boolean;
  flapImpulse: number;
  t: number;
  centerXBase?: number;
  useManualRightHand?: boolean;
}

/**
 * Generates a realistic 33-landmark skeleton for Demo / Keyboard testing mode
 * when no webcam is attached or user clicks "Demo-Modus".
 */
function buildDemoLandmarks(opts: DemoSkeletonOptions): LandmarkPoint[] {
  const {
    leanX,
    stance,
    handX,
    handY,
    handsRaised,
    hoverSpread,
    flapImpulse,
    t,
    centerXBase = 0.5,
    useManualRightHand = true,
  } = opts;

  const pts: LandmarkPoint[] = Array.from({ length: 33 }, () => ({
    x: centerXBase,
    y: 0.5,
    z: 0,
    visibility: 1,
  }));

  const cx = clamp(centerXBase + leanX * 0.15, 0.12, 0.88);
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

  const flapWave = flapImpulse > 0.05 ? Math.sin(t * 20) * 0.16 * flapImpulse : 0;
  const armSpread = hoverSpread
    ? 0.2
    : stance === 'jumping' || handsRaised
      ? 0.13
      : 0.07;

  // Left arm
  if (hoverSpread) {
    pts[LM.LEFT_ELBOW] = {
      x: cx - 0.17,
      y: shoulderY + 0.01 + flapWave * 0.5,
      z: -0.02,
      visibility: 1,
    };
    pts[LM.LEFT_WRIST] = {
      x: cx - 0.28,
      y: shoulderY - 0.01 + flapWave,
      z: -0.04,
      visibility: 1,
    };
  } else if (handsRaised) {
    pts[LM.LEFT_ELBOW] = {
      x: cx - 0.14,
      y: shoulderY - 0.04,
      z: -0.03,
      visibility: 1,
    };
    pts[LM.LEFT_WRIST] = {
      x: cx - 0.16,
      y: shoulderY - 0.18 + flapWave,
      z: -0.05,
      visibility: 1,
    };
  } else {
    const leftSwayY = Math.sin(t * 2.7 + 1.1) * 0.05 - leanX * 0.07 + flapWave;
    pts[LM.LEFT_ELBOW] = {
      x: cx - 0.14 - armSpread * 0.5,
      y: shoulderY + 0.09 + leftSwayY * 0.5,
      z: -0.02,
      visibility: 1,
    };
    pts[LM.LEFT_WRIST] = {
      x: cx - 0.18 - armSpread,
      y: stance === 'jumping' ? shoulderY - 0.08 : shoulderY + 0.12 + leftSwayY,
      z: -0.04,
      visibility: 1,
    };
  }

  // Right arm: tracks mouse cursor when enabled, otherwise mirrors athletic pose
  if (hoverSpread) {
    pts[LM.RIGHT_ELBOW] = {
      x: cx + 0.17,
      y: shoulderY + 0.01 + flapWave * 0.5,
      z: -0.02,
      visibility: 1,
    };
    pts[LM.RIGHT_WRIST] = {
      x: cx + 0.28,
      y: shoulderY - 0.01 + flapWave,
      z: -0.04,
      visibility: 1,
    };
  } else if (handsRaised) {
    pts[LM.RIGHT_ELBOW] = {
      x: cx + 0.14,
      y: shoulderY - 0.04,
      z: -0.03,
      visibility: 1,
    };
    pts[LM.RIGHT_WRIST] = {
      x: cx + 0.16,
      y: shoulderY - 0.18 + flapWave,
      z: -0.05,
      visibility: 1,
    };
  } else if (useManualRightHand) {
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
  } else {
    const rightSwayY = Math.cos(t * 2.9) * 0.05 + leanX * 0.07 + flapWave;
    pts[LM.RIGHT_ELBOW] = {
      x: cx + 0.14 + armSpread * 0.5,
      y: shoulderY + 0.09 + rightSwayY * 0.5,
      z: -0.02,
      visibility: 1,
    };
    pts[LM.RIGHT_WRIST] = {
      x: cx + 0.18 + armSpread,
      y: stance === 'jumping' ? shoulderY - 0.08 : shoulderY + 0.12 + rightSwayY,
      z: -0.04,
      visibility: 1,
    };
  }

  pts[LM.LEFT_HIP] = { x: cx - 0.055, y: hipY, z: 0, visibility: 1 };
  pts[LM.RIGHT_HIP] = { x: cx + 0.055, y: hipY, z: 0, visibility: 1 };

  const leftKick = leanX < -0.35 ? -0.06 : 0;
  const rightKick = leanX > 0.35 ? -0.06 : 0;

  pts[LM.LEFT_KNEE] = {
    x: cx - 0.065 - (stance === 'ducking' ? 0.03 : 0),
    y: kneeY + leftKick * 0.4,
    z: stance === 'ducking' ? -0.08 : 0,
    visibility: 1,
  };
  pts[LM.RIGHT_KNEE] = {
    x: cx + 0.065 + (stance === 'ducking' ? 0.03 : 0),
    y: kneeY + rightKick * 0.4,
    z: stance === 'ducking' ? -0.08 : 0,
    visibility: 1,
  };

  pts[LM.LEFT_ANKLE] = {
    x: cx - 0.07 + (leanX < -0.35 ? -0.04 : 0),
    y: ankleY + leftKick,
    z: 0,
    visibility: 1,
  };
  pts[LM.RIGHT_ANKLE] = {
    x: cx + 0.07 + (leanX > 0.35 ? 0.04 : 0),
    y: ankleY + rightKick,
    z: 0,
    visibility: 1,
  };

  return pts;
}

interface PlayerSlotTracker {
  slot: PlayerSlot;
  state: PoseState;
  calibration: CalibrationProfile | null;
  calibrationShoulderWidth: number;
  // Independent One-Euro-Filter set per player
  leanFilter: OneEuroFilter;
  cursorXFilter: OneEuroFilter;
  cursorYFilter: OneEuroFilter;
  hipYFilter: OneEuroFilter;
  shoulderYFilter: OneEuroFilter;
  depthZFilter: OneEuroFilter;
  flapFilter: OneEuroFilter;
  swimLiftFilter: OneEuroFilter;
  swimThrustFilter: OneEuroFilter;
  // Nearest-centroid identity-lock state
  lastCentroidX: number | null;
  lastCentroidY: number | null;
  lastSeenMs: number;
  // Right-hand menu cursor anchor sync state
  cursorAnchor: { dx: number; dy: number } | null;
  cursorSynced: boolean;
  needsResyncOnRaise: boolean;
  handSteadySinceMs: number;
  handSteadyRefDx: number;
  handSteadyRefDy: number;
  handDroppedSinceMs: number;
  // Hands-up-jump & phantom-jump prevention state
  wasHandsRaised: boolean;
  handsJumpCooldownUntil: number;
  handsJumpActiveUntil: number;
  prevHipY: number | null;
  prevShoulderY: number | null;
  prevPoseTimeMs: number;
  jumpConfirmFrames: number;
  wasJumpingStance: boolean;
  // Zero-G arm-flap, 3D swim & forgiving hover tracking
  prevLeftWristRelY: number | null;
  prevRightWristRelY: number | null;
  prevWristSpanNorm: number | null;
  prevAvgWristZRel: number | null;
  prevFlapTimeMs: number;
  flapEnergy: number;
  swimLiftEnergy: number;
  swimThrustEnergy: number;
  hoverGraceUntil: number;
  // Demo mode per-player transient state
  demoJumpUntil: number;
  demoDuckUntil: number;
  demoHandsJumpCooldownUntil: number;
  demoHandsJumpActiveUntil: number;
  demoDepthZ: number;
  demoFlapEnergy: number;
  demoLastTickMs: number;
}

function createSlotTracker(slot: PlayerSlot): PlayerSlotTracker {
  return {
    slot,
    state: createEmptyPoseState(slot),
    calibration: null,
    calibrationShoulderWidth: 0.16,
    leanFilter: new OneEuroFilter(2.2, 0.14),
    cursorXFilter: new OneEuroFilter(1.4, 0.22),
    cursorYFilter: new OneEuroFilter(1.4, 0.22),
    hipYFilter: new OneEuroFilter(3.4, 0.75),
    shoulderYFilter: new OneEuroFilter(3.4, 0.75),
    depthZFilter: new OneEuroFilter(1.6, 0.14),
    flapFilter: new OneEuroFilter(4.0, 0.25),
    swimLiftFilter: new OneEuroFilter(3.8, 0.22),
    swimThrustFilter: new OneEuroFilter(2.8, 0.18),
    lastCentroidX: null,
    lastCentroidY: null,
    lastSeenMs: 0,
    cursorAnchor: null,
    cursorSynced: false,
    needsResyncOnRaise: true,
    handSteadySinceMs: 0,
    handSteadyRefDx: 0,
    handSteadyRefDy: 0,
    handDroppedSinceMs: 0,
    wasHandsRaised: false,
    handsJumpCooldownUntil: 0,
    handsJumpActiveUntil: 0,
    prevHipY: null,
    prevShoulderY: null,
    prevPoseTimeMs: 0,
    jumpConfirmFrames: 0,
    wasJumpingStance: false,
    prevLeftWristRelY: null,
    prevRightWristRelY: null,
    prevWristSpanNorm: null,
    prevAvgWristZRel: null,
    prevFlapTimeMs: 0,
    flapEnergy: 0,
    swimLiftEnergy: 0,
    swimThrustEnergy: 0,
    hoverGraceUntil: 0,
    demoJumpUntil: 0,
    demoDuckUntil: 0,
    demoHandsJumpCooldownUntil: 0,
    demoHandsJumpActiveUntil: 0,
    demoDepthZ: 0,
    demoFlapEnergy: 0,
    demoLastTickMs: performance.now(),
  };
}

interface PoseCandidate {
  landmarks: LandmarkPoint[];
  cx: number;
  cy: number;
  score: number;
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
  private playerMode: PlayerMode = 1;
  private desiredNumPoses: PlayerMode = 1;
  private isReconfiguring = false;
  private trackingFps = 0;

  private slots: [PlayerSlotTracker, PlayerSlotTracker] = [
    createSlotTracker(0),
    createSlotTracker(1),
  ];

  private listeners = new Set<(state: PoseState) => void>();

  // Tracking FPS counter
  private fpsFrames = 0;
  private fpsLastCheck = performance.now();

  // Demo keyboard/mouse & Touch swipe controls
  private demoKeys = new Set<string>();
  private demoMouse = { x: 0.65, y: 0.4 };
  private touchLane: -1 | 0 | 1 = 0; // -1 = left, 0 = center, +1 = right
  private touchOverrideUntil = 0;
  private touchStartX = 0;
  private touchStartY = 0;
  private touchStartTime = 0;
  private touchTracking = false;
  private touchHandledSwipe = false;
  private touchListenersAttached = false;
  private demoListenersAttached = false;

  public onUpdate(cb: (state: PoseState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /**
   * Returns P1 (`slot 0`) PoseState for full backwards compatibility.
   */
  public getState(): PoseState {
    return this.slots[0].state;
  }

  public setPlayerMode(mode: PlayerMode): void {
    if (this.playerMode === mode) return;
    this.playerMode = mode;
    this.desiredNumPoses = mode;

    // Reset P2 slot cleanly so no stale landmarks or filter history leak across mode switches
    this.resetSlot(1);

    if (this.demoMode) {
      this.slots[0].calibration = this.buildDefaultDemoCalibration(mode === 2 ? 0.28 : 0.5);
      this.slots[1].calibration = this.buildDefaultDemoCalibration(0.72);
    }

    if (this.landmarker) {
      void this.applyNumPosesToLandmarker(mode);
    }
  }

  public getPlayerMode(): PlayerMode {
    return this.playerMode;
  }

  public getPlayerPose(slot: PlayerSlot): PoseState {
    return this.slots[slot].state;
  }

  public getActivePoses(): PoseState[] {
    return this.playerMode === 2
      ? [this.slots[0].state, this.slots[1].state]
      : [this.slots[0].state];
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

  public getCalibration(slot: PlayerSlot = 0): CalibrationProfile | null {
    return this.slots[slot].calibration;
  }

  /**
   * Resets the right-hand menu cursor neutral anchor so it re-centers cleanly
   * the next time the player raises their right hand.
   */
  public resetHandAnchor(slot?: PlayerSlot): void {
    const targets: PlayerSlot[] = slot !== undefined ? [slot] : [0, 1];
    for (const s of targets) {
      const t = this.slots[s];
      t.cursorAnchor = null;
      t.cursorSynced = false;
      t.needsResyncOnRaise = true;
      t.handSteadySinceMs = 0;
      t.cursorXFilter.reset();
      t.cursorYFilter.reset();
    }
  }

  /**
   * Immediately locks the player's current right-hand position relative to right shoulder
   * as the neutral screen-center (0.5, 0.5) anchor for the menu cursor.
   */
  public syncHandAnchor(slot: PlayerSlot = 0): boolean {
    const t = this.slots[slot];
    if (this.demoMode) {
      t.cursorAnchor = { dx: 0, dy: 0 };
      t.cursorSynced = true;
      t.needsResyncOnRaise = false;
      return true;
    }
    const lm = t.state.landmarks;
    if (lm.length < 29) return false;
    const rSh = lm[LM.RIGHT_SHOULDER];
    const rWri = lm[LM.RIGHT_WRIST];
    if (rWri.visibility < 0.35) return false;

    const rIdx = lm[LM.RIGHT_INDEX];
    const rPnk = lm[LM.RIGHT_PINKY];
    let hx = rWri.x * 0.5;
    let hy = rWri.y * 0.5;
    let wSum = 0.5;
    if (rIdx && rIdx.visibility >= 0.35) {
      hx += rIdx.x * 0.25;
      hy += rIdx.y * 0.25;
      wSum += 0.25;
    }
    if (rPnk && rPnk.visibility >= 0.35) {
      hx += rPnk.x * 0.25;
      hy += rPnk.y * 0.25;
      wSum += 0.25;
    }
    hx /= wSum;
    hy /= wSum;

    const normTorso = Math.max(0.12, t.calibration?.torsoHeight ?? 0.22);
    t.cursorAnchor = {
      dx: (hx - rSh.x) / normTorso,
      dy: (hy - rSh.y) / normTorso,
    };
    t.cursorSynced = true;
    t.needsResyncOnRaise = false;
    t.cursorXFilter.reset();
    t.cursorYFilter.reset();
    return true;
  }

  private async applyNumPosesToLandmarker(mode: PlayerMode): Promise<void> {
    if (!this.landmarker || this.isReconfiguring) return;
    this.isReconfiguring = true;
    try {
      await this.landmarker.setOptions({ numPoses: mode });
    } catch {
      // Fallback: cleanly close and recreate the landmarker without leaking GPU/WASM resources
      try {
        this.landmarker.close();
      } catch {
        // Ignore close errors
      }
      this.landmarker = null;
      await this.initModel();
    } finally {
      this.isReconfiguring = false;
      // If mode changed again while reconfiguring, apply latest desired mode
      if (this.landmarker && this.desiredNumPoses !== mode) {
        void this.applyNumPosesToLandmarker(this.desiredNumPoses);
      }
    }
  }

  public async initModel(onProgress?: (msg: string) => void): Promise<void> {
    if (this.landmarker) {
      if (this.desiredNumPoses !== this.playerMode) {
        await this.applyNumPosesToLandmarker(this.playerMode);
      }
      return;
    }
    onProgress?.('Lade KI-Bewegungstracking (MediaPipe)...');
    const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
    const numPoses = this.playerMode;
    try {
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: POSE_MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numPoses,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.55,
      });
    } catch {
      // Fallback to CPU if WebGL delegate fails on certain mobile browsers
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: POSE_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numPoses,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.55,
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

  private buildDefaultDemoCalibration(
    centerX: number,
    slot: PlayerSlot = 0
  ): CalibrationProfile {
    const is2P = this.playerMode === 2;
    return {
      standingNoseY: 0.2,
      standingShoulderY: 0.32,
      standingHipY: 0.55,
      standingAnkleY: 0.89,
      torsoHeight: 0.23,
      centerX,
      calibratedAt: Date.now(),
      zoneMinX: is2P ? (slot === 0 ? ZONE_BOUNDS.P1_MIN_X : ZONE_BOUNDS.P2_MIN_X) : 0.06,
      zoneMaxX: is2P ? (slot === 0 ? ZONE_BOUNDS.P1_MAX_X : ZONE_BOUNDS.P2_MAX_X) : 0.94,
      ready: true,
    };
  }

  public startDemoMode(): void {
    this.stopCameraStream();
    this.demoMode = true;
    this.touchLane = 0;
    this.slots[0].calibration = this.buildDefaultDemoCalibration(
      this.playerMode === 2 ? ZONE_BOUNDS.P1_IDEAL_X : 0.5,
      0
    );
    this.slots[0].calibrationShoulderWidth = 0.16;
    this.slots[1].calibration = this.buildDefaultDemoCalibration(
      ZONE_BOUNDS.P2_IDEAL_X,
      1
    );
    this.slots[1].calibrationShoulderWidth = 0.16;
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
   * Calibrates a specific player slot (`0` = P1, `1` = P2) from its current posture.
   */
  public calibrateSlot(slot: PlayerSlot): boolean {
    const tracker = this.slots[slot];
    if (this.demoMode) {
      const defaultCenter =
        this.playerMode === 2
          ? slot === 0
            ? ZONE_BOUNDS.P1_IDEAL_X
            : ZONE_BOUNDS.P2_IDEAL_X
          : 0.5;
      tracker.calibration = this.buildDefaultDemoCalibration(defaultCenter, slot);
      tracker.calibrationShoulderWidth = 0.16;
      return true;
    }

    const lm = tracker.state.landmarks;
    if (lm.length < 29) return false;

    const nose = lm[LM.NOSE];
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
    const standingNoseY =
      nose.visibility >= 0.3 ? nose.y : shoulderY - torsoHeight * 0.45;
    const shoulderWidth = Math.max(0.08, Math.abs(rSh.x - lSh.x));

    const is2P = this.playerMode === 2;
    const zoneMinX = is2P
      ? slot === 0
        ? ZONE_BOUNDS.P1_MIN_X
        : ZONE_BOUNDS.P2_MIN_X
      : 0.06;
    const zoneMaxX = is2P
      ? slot === 0
        ? ZONE_BOUNDS.P1_MAX_X
        : ZONE_BOUNDS.P2_MAX_X
      : 0.94;
    const { status } = this.evaluateZone(slot, centerX);

    tracker.calibration = {
      standingNoseY,
      standingShoulderY: shoulderY,
      standingHipY: hipY,
      standingAnkleY: ankleY,
      torsoHeight,
      centerX,
      calibratedAt: Date.now(),
      zoneMinX,
      zoneMaxX,
      ready: status === 'ok',
    };
    tracker.calibrationShoulderWidth = shoulderWidth;
    tracker.depthZFilter.reset();
    return true;
  }

  /**
   * Captures current standing baseline (centerX, nose/shoulder/hip heights) during
   * game countdown so whichever spot a player stands on in their half maps to leanX = 0.0.
   */
  public captureStandingBaseline(slot?: PlayerSlot): boolean {
    if (slot === undefined) {
      const p1Ok = this.captureStandingBaseline(0);
      if (this.playerMode === 2) {
        const p2Ok = this.captureStandingBaseline(1);
        return p1Ok || p2Ok;
      }
      return p1Ok;
    }

    const tracker = this.slots[slot];
    if (this.demoMode) {
      const defaultCenter =
        this.playerMode === 2
          ? slot === 0
            ? ZONE_BOUNDS.P1_IDEAL_X
            : ZONE_BOUNDS.P2_IDEAL_X
          : 0.5;
      tracker.calibration = this.buildDefaultDemoCalibration(defaultCenter, slot);
      tracker.calibrationShoulderWidth = 0.16;
      return true;
    }

    const lm = tracker.state.landmarks;
    if (!tracker.state.detected || lm.length < 29) return false;
    if (tracker.state.stance === 'ducking' || tracker.state.stance === 'jumping') {
      return false;
    }

    const nose = lm[LM.NOSE];
    const lSh = lm[LM.LEFT_SHOULDER];
    const rSh = lm[LM.RIGHT_SHOULDER];
    const lHip = lm[LM.LEFT_HIP];
    const rHip = lm[LM.RIGHT_HIP];
    const lAnk = lm[LM.LEFT_ANKLE];
    const rAnk = lm[LM.RIGHT_ANKLE];

    const shoulderY = (lSh.y + rSh.y) * 0.5;
    const hipY = (lHip.y + rHip.y) * 0.5;
    const torsoHeight = Math.max(0.12, hipY - shoulderY);
    const standingNoseY =
      nose.visibility >= 0.3 ? nose.y : shoulderY - torsoHeight * 0.45;
    const rawCenterX = (lHip.x + rHip.x + lSh.x + rSh.x) * 0.25;
    const is2P = this.playerMode === 2;
    const centerX = is2P
      ? slot === 0
        ? clamp(rawCenterX, 0.08, 0.49)
        : clamp(rawCenterX, 0.5, 0.92)
      : clamp(rawCenterX, 0.1, 0.9);
    const ankleY =
      lAnk.visibility > 0.3 && rAnk.visibility > 0.3
        ? (lAnk.y + rAnk.y) * 0.5
        : Math.min(0.95, hipY + torsoHeight * 1.45);
    const shoulderWidth = Math.max(0.08, Math.abs(rSh.x - lSh.x));

    const zoneMinX = is2P
      ? slot === 0
        ? ZONE_BOUNDS.P1_MIN_X
        : ZONE_BOUNDS.P2_MIN_X
      : 0.06;
    const zoneMaxX = is2P
      ? slot === 0
        ? ZONE_BOUNDS.P1_MAX_X
        : ZONE_BOUNDS.P2_MAX_X
      : 0.94;

    tracker.calibration = {
      standingNoseY,
      standingShoulderY: shoulderY,
      standingHipY: hipY,
      standingAnkleY: ankleY,
      torsoHeight,
      centerX,
      calibratedAt: Date.now(),
      zoneMinX,
      zoneMaxX,
      ready: true,
    };
    tracker.calibrationShoulderWidth = shoulderWidth;
    return true;
  }

  public captureStandingCenter(slot?: PlayerSlot): boolean {
    return this.captureStandingBaseline(slot);
  }

  /**
   * Calibrates P1 (and P2 if active & detected in 2P mode).
   */
  public calibrate(): boolean {
    const p1Ok = this.calibrateSlot(0);
    if (this.playerMode === 2) {
      const p2Ok = this.calibrateSlot(1);
      return p1Ok || p2Ok;
    }
    return p1Ok;
  }

  /**
   * Captures current standing posture as baseline for ducking / jumping / leaning.
   * Calibrates P1 (and P2 when in 2P mode) and returns P1's CalibrationProfile.
   */
  public calibrateFromCurrentPose(): CalibrationProfile | null {
    this.calibrateSlot(0);
    if (this.playerMode === 2) {
      this.calibrateSlot(1);
    }
    return this.slots[0].calibration;
  }

  private resetSlotFilters(slot: PlayerSlot): void {
    const t = this.slots[slot];
    t.leanFilter.reset();
    t.cursorXFilter.reset();
    t.cursorYFilter.reset();
    t.hipYFilter.reset();
    t.shoulderYFilter.reset();
    t.depthZFilter.reset();
    t.flapFilter.reset();
    t.swimLiftFilter.reset();
    t.swimThrustFilter.reset();
  }

  private resetSlot(slot: PlayerSlot): void {
    const t = this.slots[slot];
    t.state = createEmptyPoseState(slot);
    t.lastCentroidX = null;
    t.lastCentroidY = null;
    t.lastSeenMs = 0;
    t.cursorAnchor = null;
    t.cursorSynced = false;
    t.needsResyncOnRaise = true;
    t.handSteadySinceMs = 0;
    t.handDroppedSinceMs = 0;
    t.wasHandsRaised = false;
    t.handsJumpCooldownUntil = 0;
    t.handsJumpActiveUntil = 0;
    t.prevHipY = null;
    t.prevShoulderY = null;
    t.prevPoseTimeMs = 0;
    t.jumpConfirmFrames = 0;
    t.wasJumpingStance = false;
    t.prevLeftWristRelY = null;
    t.prevRightWristRelY = null;
    t.prevWristSpanNorm = null;
    t.prevAvgWristZRel = null;
    t.prevFlapTimeMs = 0;
    t.flapEnergy = 0;
    t.swimLiftEnergy = 0;
    t.swimThrustEnergy = 0;
    t.hoverGraceUntil = 0;
    t.demoJumpUntil = 0;
    t.demoDuckUntil = 0;
    t.demoHandsJumpCooldownUntil = 0;
    t.demoHandsJumpActiveUntil = 0;
    t.demoDepthZ = 0;
    t.demoFlapEnergy = 0;
    this.resetSlotFilters(slot);
  }

  private resetFilters(): void {
    this.resetSlotFilters(0);
    this.resetSlotFilters(1);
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
      this.isReconfiguring ||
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
      this.trackingFps = Math.round(
        (this.fpsFrames * 1000) / (now - this.fpsLastCheck)
      );
      this.fpsFrames = 0;
      this.fpsLastCheck = now;
    }

    // Mirror X when using front camera so movement matches TV mirror view
    const mirror = this.facing === 'user';
    const rawList = result.landmarks ?? [];
    const candidates: PoseCandidate[] = [];

    for (let i = 0; i < rawList.length; i++) {
      const raw = rawList[i];
      if (!raw || raw.length < 29) continue;
      const landmarks: LandmarkPoint[] = raw.map((p) => ({
        x: mirror ? 1 - p.x : p.x,
        y: p.y,
        z: p.z,
        visibility: p.visibility ?? 0.9,
      }));
      const nose = landmarks[LM.NOSE];
      const lSh = landmarks[LM.LEFT_SHOULDER];
      const rSh = landmarks[LM.RIGHT_SHOULDER];
      const lHip = landmarks[LM.LEFT_HIP];
      const rHip = landmarks[LM.RIGHT_HIP];
      const cx = (lSh.x + rSh.x + lHip.x + rHip.x) * 0.25;
      const cy = (lSh.y + rSh.y + lHip.y + rHip.y) * 0.25;
      const score =
        (nose?.visibility ?? 0.5) +
        lSh.visibility +
        rSh.visibility +
        lHip.visibility +
        rHip.visibility;
      candidates.push({ landmarks, cx, cy, score });
    }

    const assigned = this.assignCandidatesToSlots(candidates, now);

    if (assigned[0]) {
      this.processSlotLandmarks(0, assigned[0].landmarks, now);
    } else {
      this.markSlotUndetected(0, now);
    }

    if (this.playerMode === 2) {
      if (assigned[1]) {
        this.processSlotLandmarks(1, assigned[1].landmarks, now);
      } else {
        this.markSlotUndetected(1, now);
      }
    } else {
      this.markSlotUndetected(1, now);
    }

    this.emit();
  }

  /**
   * Evaluates a player's horizontal position against the 1P/2P play-area bounds.
   * 2P active zones: P1 = 0.02..0.47 (buffer 0.47..0.50), P2 = 0.53..0.98 (buffer 0.50..0.53).
   */
  private evaluateZone(
    slot: PlayerSlot,
    centerX: number
  ): { status: ZoneStatus; message?: string } {
    if (this.playerMode === 1) {
      if (centerX < 0.08 || centerX > 0.92) {
        return { status: 'too-edge', message: 'Etwas weiter zur Mitte' };
      }
      return { status: 'ok' };
    }

    if (slot === 0) {
      if (centerX > ZONE_BOUNDS.P1_MAX_X) {
        return { status: 'too-center', message: 'Spieler 1 etwas nach links' };
      }
      if (centerX < 0.06) {
        return { status: 'too-edge', message: 'Spieler 1 etwas weiter zur Mitte' };
      }
      return { status: 'ok' };
    }

    if (centerX < ZONE_BOUNDS.P2_MIN_X) {
      return { status: 'too-center', message: 'Spieler 2 etwas nach rechts' };
    }
    if (centerX > 0.94) {
      return { status: 'too-edge', message: 'Spieler 2 etwas weiter zur Mitte' };
    }
    return { status: 'ok' };
  }

  /**
   * Hard 2P Half-Screen Partition Tracker with 0.5s grace window.
   * Delegates to `assignCandidatesByZone`:
   *  - P1 (slot 0): strictly cx < 0.50
   *  - P2 (slot 1): strictly cx >= 0.50
   * Avatars can NEVER swap across the center line.
   */
  private assignCandidatesToSlots(
    candidates: PoseCandidate[],
    now: number
  ): [PoseCandidate | null, PoseCandidate | null] {
    const out = assignCandidatesByZone(
      candidates,
      this.playerMode,
      [this.slots[0], this.slots[1]],
      now,
      SLOT_GRACE_MS
    );

    for (const idx of [0, 1] as const) {
      const matched = out[idx];
      const tracker = this.slots[idx];
      if (matched) {
        // If re-acquiring after grace window expired, reset filters cleanly
        if (tracker.lastCentroidX === null) {
          this.resetSlotFilters(idx);
        }
        tracker.lastCentroidX = matched.cx;
        tracker.lastCentroidY = matched.cy;
        tracker.lastSeenMs = now;
      }
    }

    return out;
  }

  private markSlotUndetected(slot: PlayerSlot, now: number): void {
    const tracker = this.slots[slot];
    if (
      tracker.lastCentroidX !== null &&
      now - tracker.lastSeenMs > SLOT_GRACE_MS
    ) {
      tracker.lastCentroidX = null;
      tracker.lastCentroidY = null;
    }
    tracker.wasHandsRaised = false;
    tracker.prevHipY = null;
    tracker.prevShoulderY = null;
    tracker.prevPoseTimeMs = 0;
    tracker.jumpConfirmFrames = 0;
    tracker.wasJumpingStance = false;
    tracker.prevLeftWristRelY = null;
    tracker.prevRightWristRelY = null;
    tracker.prevWristSpanNorm = null;
    tracker.prevAvgWristZRel = null;
    tracker.flapEnergy = Math.max(0, tracker.flapEnergy * 0.85);
    tracker.swimLiftEnergy = Math.max(0, tracker.swimLiftEnergy * 0.85);
    tracker.swimThrustEnergy *= 0.8;
    tracker.hoverGraceUntil = 0;

    const missingMsg =
      this.playerMode === 2
        ? slot === 0
          ? 'Spieler 1 nicht im Bild'
          : 'Spieler 2 nicht im Bild'
        : slot === 0
          ? 'Stell dich ins Kamerabild'
          : undefined;

    tracker.state = {
      ...tracker.state,
      playerIndex: slot,
      detected: false,
      stance: 'standing',
      jumpHeight: 0,
      duckAmount: 0,
      handsRaised: false,
      handsRaisedJump: false,
      flapImpulse: 0,
      hoverSpread: false,
      swimThrustZ: 0,
      swimLiftY: 0,
      swimState: 'sinking',
      zoneStatus: 'missing',
      zoneMessage: missingMsg,
      cursor: { ...tracker.state.cursor, active: false },
      trackingFps: this.trackingFps,
    };
  }

  private toBodyPoint(
    lm: LandmarkPoint,
    centerX: number,
    xGain: number,
    visThreshold = 0.35
  ): BodyPoint {
    return {
      x: clamp((lm.x - centerX) * xGain, -1, 1),
      y: clamp(1 - lm.y, 0, 1),
      visible: lm.visibility >= visThreshold,
    };
  }

  private updateDemoPose(now: number): void {
    const tSec = now / 1000;
    const is2P = this.playerMode === 2;

    // --- PLAYER 1 (slot 0) ---
    const p1 = this.slots[0];
    const p1Dt = Math.min(0.1, Math.max(0.001, (now - p1.demoLastTickMs) / 1000));
    p1.demoLastTickMs = now;

    let p1TargetLean = this.touchLane * 0.92;
    const p1Left = is2P
      ? this.demoKeys.has('KeyA')
      : this.demoKeys.has('KeyA') || this.demoKeys.has('ArrowLeft');
    const p1Right = is2P
      ? this.demoKeys.has('KeyD')
      : this.demoKeys.has('KeyD') || this.demoKeys.has('ArrowRight');
    const p1Duck = is2P
      ? this.demoKeys.has('KeyS') || this.demoKeys.has('ControlLeft')
      : this.demoKeys.has('KeyS') ||
        this.demoKeys.has('ArrowDown') ||
        this.demoKeys.has('ControlLeft');
    const p1JumpKey = is2P
      ? this.demoKeys.has('KeyW') || this.demoKeys.has('Space')
      : this.demoKeys.has('KeyW') ||
        this.demoKeys.has('ArrowUp') ||
        this.demoKeys.has('Space');
    const p1Space = this.demoKeys.has('Space');
    const p1DepthBack = this.demoKeys.has('KeyQ');
    const p1DepthFwd = this.demoKeys.has('KeyE');
    const p1HoverRaw = is2P
      ? this.demoKeys.has('ShiftLeft')
      : this.demoKeys.has('ShiftLeft') || this.demoKeys.has('ShiftRight');
    if (p1HoverRaw) {
      p1.hoverGraceUntil = now + HOVER_GRACE_MS;
    }
    const p1Hover = p1HoverRaw || now < p1.hoverGraceUntil;

    if (p1Left) {
      p1TargetLean = -0.92;
      this.touchLane = 0;
    } else if (p1Right) {
      p1TargetLean = 0.92;
      this.touchLane = 0;
    }

    let p1Stance: Stance = 'standing';
    if (now < p1.demoDuckUntil || p1Duck) {
      p1Stance = 'ducking';
    } else if (now < p1.demoJumpUntil || p1JumpKey) {
      p1Stance = 'jumping';
    }

    const p1TargetDepth = p1DepthFwd ? 0.85 : p1DepthBack ? -0.85 : 0;
    p1.demoDepthZ += (p1TargetDepth - p1.demoDepthZ) * Math.min(1, p1Dt * 8);

    const p1HandsRaised = p1Space || p1Stance === 'jumping';
    if (
      p1Space &&
      !p1.wasHandsRaised &&
      now >= p1.demoHandsJumpCooldownUntil
    ) {
      p1.demoHandsJumpCooldownUntil = now + HANDS_JUMP_COOLDOWN_MS;
      p1.demoHandsJumpActiveUntil = now + HANDS_JUMP_PULSE_MS;
    }
    p1.wasHandsRaised = p1Space;
    const p1HandsRaisedJump = now < p1.demoHandsJumpActiveUntil;

    if (p1Space) {
      p1.demoFlapEnergy = Math.min(1, p1.demoFlapEnergy + p1Dt * 5.2);
    } else {
      p1.demoFlapEnergy = Math.max(0, p1.demoFlapEnergy - p1Dt * 1.65);
    }

    const p1SmoothedLean = p1.leanFilter.filter(p1TargetLean, now);
    const p1CenterBase = is2P ? 0.28 : 0.5;
    const p1Landmarks = buildDemoLandmarks({
      leanX: p1SmoothedLean,
      stance: p1Stance,
      handX: is2P ? clamp(this.demoMouse.x * 0.5, 0.04, 0.48) : this.demoMouse.x,
      handY: this.demoMouse.y,
      handsRaised: p1HandsRaised,
      hoverSpread: p1Hover,
      flapImpulse: p1.demoFlapEnergy,
      t: tSec,
      centerXBase: p1CenterBase,
      useManualRightHand: true,
    });

    const p1DiveKey = is2P
      ? this.demoKeys.has('KeyC')
      : this.demoKeys.has('KeyC') || this.demoKeys.has('ArrowDown');
    const p1SwimForward = this.demoKeys.has('KeyW');
    const p1SwimBackward = this.demoKeys.has('KeyS');
    const p1SwimThrustZ = p1SwimForward ? -0.85 : p1SwimBackward ? 0.85 : 0;
    const p1SwimLiftY = p1Space ? 0.9 : clamp(p1.demoFlapEnergy * 0.8, 0, 1);
    const p1SwimState: SwimState = p1Hover
      ? 'hovering'
      : p1DiveKey
        ? 'diving'
        : p1SwimLiftY > 0.12 || Math.abs(p1SwimThrustZ) > 0.14
          ? 'swimming'
          : 'sinking';

    const p1Gain = is2P ? 3.4 : 2.15;
    p1.state = {
      playerIndex: 0,
      detected: true,
      demoMode: true,
      landmarks: p1Landmarks,
      leanX: p1SmoothedLean,
      stance: p1Stance,
      jumpHeight: p1Stance === 'jumping' ? 1 : 0,
      duckAmount: p1Stance === 'ducking' ? 1 : 0,
      armsSpread: p1Stance === 'jumping' || p1Hover,
      handsRaised: p1HandsRaised,
      handsRaisedJump: p1HandsRaisedJump,
      cursor: {
        active: !this.touchTracking && now > this.touchOverrideUntil,
        x: this.demoMouse.x,
        y: this.demoMouse.y,
        hand: 'right',
      },
      cursorSynced: true,
      cursorAnchor: { dx: 0, dy: 0 },
      pauseGestureActive: this.demoKeys.has('KeyP'),
      head: this.toBodyPoint(p1Landmarks[LM.NOSE], p1CenterBase, p1Gain),
      leftHand: this.toBodyPoint(p1Landmarks[LM.LEFT_WRIST], p1CenterBase, p1Gain),
      rightHand: this.toBodyPoint(p1Landmarks[LM.RIGHT_WRIST], p1CenterBase, p1Gain),
      leftFoot: this.toBodyPoint(p1Landmarks[LM.LEFT_ANKLE], p1CenterBase, p1Gain),
      rightFoot: this.toBodyPoint(p1Landmarks[LM.RIGHT_ANKLE], p1CenterBase, p1Gain),
      depthZ: clamp(p1.demoDepthZ, -1, 1),
      flapImpulse: clamp(p1.demoFlapEnergy, 0, 1),
      hoverSpread: p1Hover,
      swimThrustZ: p1SwimThrustZ,
      swimLiftY: p1SwimLiftY,
      swimState: p1SwimState,
      zoneStatus: 'ok',
      zoneMessage: undefined,
      trackingFps: 60,
    };

    // --- PLAYER 2 (slot 1) ---
    const p2 = this.slots[1];
    if (is2P) {
      const p2Dt = Math.min(0.1, Math.max(0.001, (now - p2.demoLastTickMs) / 1000));
      p2.demoLastTickMs = now;

      let p2TargetLean = 0;
      if (this.demoKeys.has('ArrowLeft')) p2TargetLean = -0.92;
      else if (this.demoKeys.has('ArrowRight')) p2TargetLean = 0.92;

      const p2Duck = this.demoKeys.has('ArrowDown');
      const p2ActionKey =
        this.demoKeys.has('Enter') || this.demoKeys.has('ShiftRight');
      const p2JumpKey = this.demoKeys.has('ArrowUp') || p2ActionKey;
      const p2DepthBack = this.demoKeys.has('KeyN');
      const p2DepthFwd = this.demoKeys.has('KeyM');
      const p2HoverRaw =
        this.demoKeys.has('ControlRight') || this.demoKeys.has('Slash');
      if (p2HoverRaw) {
        p2.hoverGraceUntil = now + HOVER_GRACE_MS;
      }
      const p2Hover = p2HoverRaw || now < p2.hoverGraceUntil;

      let p2Stance: Stance = 'standing';
      if (now < p2.demoDuckUntil || p2Duck) {
        p2Stance = 'ducking';
      } else if (now < p2.demoJumpUntil || p2JumpKey) {
        p2Stance = 'jumping';
      }

      const p2TargetDepth = p2DepthFwd ? 0.85 : p2DepthBack ? -0.85 : 0;
      p2.demoDepthZ += (p2TargetDepth - p2.demoDepthZ) * Math.min(1, p2Dt * 8);

      const p2HandsRaised = p2ActionKey || p2Stance === 'jumping';
      if (
        p2ActionKey &&
        !p2.wasHandsRaised &&
        now >= p2.demoHandsJumpCooldownUntil
      ) {
        p2.demoHandsJumpCooldownUntil = now + HANDS_JUMP_COOLDOWN_MS;
        p2.demoHandsJumpActiveUntil = now + HANDS_JUMP_PULSE_MS;
      }
      p2.wasHandsRaised = p2ActionKey;
      const p2HandsRaisedJump = now < p2.demoHandsJumpActiveUntil;

      if (p2ActionKey) {
        p2.demoFlapEnergy = Math.min(1, p2.demoFlapEnergy + p2Dt * 5.2);
      } else {
        p2.demoFlapEnergy = Math.max(0, p2.demoFlapEnergy - p2Dt * 1.65);
      }

      const p2SmoothedLean = p2.leanFilter.filter(p2TargetLean, now);
      const p2CenterBase = 0.72;
      const p2Landmarks = buildDemoLandmarks({
        leanX: p2SmoothedLean,
        stance: p2Stance,
        handX: p2CenterBase + 0.16,
        handY: 0.4,
        handsRaised: p2HandsRaised,
        hoverSpread: p2Hover,
        flapImpulse: p2.demoFlapEnergy,
        t: tSec + 0.7,
        centerXBase: p2CenterBase,
        useManualRightHand: false,
      });

      const p2SwimForward = this.demoKeys.has('ArrowUp');
      const p2SwimBackward = this.demoKeys.has('ArrowDown');
      const p2SwimThrustZ = p2SwimForward ? -0.85 : p2SwimBackward ? 0.85 : 0;
      const p2SwimLiftY = p2ActionKey ? 0.9 : clamp(p2.demoFlapEnergy * 0.8, 0, 1);
      const p2SwimState: SwimState = p2Hover
        ? 'hovering'
        : p2SwimLiftY > 0.12 || Math.abs(p2SwimThrustZ) > 0.14
          ? 'swimming'
          : 'sinking';

      const p2Gain = 3.4;
      p2.state = {
        playerIndex: 1,
        detected: true,
        demoMode: true,
        landmarks: p2Landmarks,
        leanX: p2SmoothedLean,
        stance: p2Stance,
        jumpHeight: p2Stance === 'jumping' ? 1 : 0,
        duckAmount: p2Stance === 'ducking' ? 1 : 0,
        armsSpread: p2Stance === 'jumping' || p2Hover,
        handsRaised: p2HandsRaised,
        handsRaisedJump: p2HandsRaisedJump,
        cursor: {
          active: false,
          x: 0.72,
          y: 0.5,
          hand: 'none',
        },
        cursorSynced: true,
        cursorAnchor: { dx: 0, dy: 0 },
        pauseGestureActive: false,
        head: this.toBodyPoint(p2Landmarks[LM.NOSE], p2CenterBase, p2Gain),
        leftHand: this.toBodyPoint(p2Landmarks[LM.LEFT_WRIST], p2CenterBase, p2Gain),
        rightHand: this.toBodyPoint(p2Landmarks[LM.RIGHT_WRIST], p2CenterBase, p2Gain),
        leftFoot: this.toBodyPoint(p2Landmarks[LM.LEFT_ANKLE], p2CenterBase, p2Gain),
        rightFoot: this.toBodyPoint(p2Landmarks[LM.RIGHT_ANKLE], p2CenterBase, p2Gain),
        depthZ: clamp(p2.demoDepthZ, -1, 1),
        flapImpulse: clamp(p2.demoFlapEnergy, 0, 1),
        hoverSpread: p2Hover,
        swimThrustZ: p2SwimThrustZ,
        swimLiftY: p2SwimLiftY,
        swimState: p2SwimState,
        zoneStatus: 'ok',
        zoneMessage: undefined,
        trackingFps: 60,
      };
    } else {
      p2.state = createEmptyPoseState(1);
    }

    this.emit();
  }

  private processSlotLandmarks(
    slot: PlayerSlot,
    lm: LandmarkPoint[],
    now: number
  ): void {
    const tracker = this.slots[slot];
    const nose = lm[LM.NOSE];
    const lSh = lm[LM.LEFT_SHOULDER];
    const rSh = lm[LM.RIGHT_SHOULDER];
    const lHip = lm[LM.LEFT_HIP];
    const rHip = lm[LM.RIGHT_HIP];
    const lWri = lm[LM.LEFT_WRIST];
    const rWri = lm[LM.RIGHT_WRIST];
    const lAnk = lm[LM.LEFT_ANKLE];
    const rAnk = lm[LM.RIGHT_ANKLE];

    const shoulderY = tracker.shoulderYFilter.filter((lSh.y + rSh.y) * 0.5, now);
    const hipY = tracker.hipYFilter.filter((lHip.y + rHip.y) * 0.5, now);
    const bodyCenterX = (lSh.x + rSh.x + lHip.x + rHip.x) * 0.25;
    const torsoTilt = (lSh.x + rSh.x) * 0.5 - (lHip.x + rHip.x) * 0.5;
    const currentTorsoHeight = Math.max(0.1, hipY - shoulderY);

    // Auto-bootstrap calibration if not yet explicitly calibrated
    const defaultCenterX =
      this.playerMode === 2
        ? slot === 0
          ? ZONE_BOUNDS.P1_IDEAL_X
          : ZONE_BOUNDS.P2_IDEAL_X
        : 0.5;
    const cal = tracker.calibration ?? {
      standingNoseY: 0.2,
      standingShoulderY: 0.32,
      standingHipY: 0.56,
      standingAnkleY: 0.88,
      torsoHeight: Math.max(0.14, currentTorsoHeight),
      centerX: defaultCenterX,
      calibratedAt: 0,
    };

    // Compact Centered Steering: ±0.10 frame width + gentle torsoTilt reaches full ±1.0 with calm ±0.08 deadzone
    let rawLean: number;
    if (this.playerMode === 2) {
      const compactShift = (bodyCenterX - cal.centerX) / 0.10;
      const tiltComponent = torsoTilt * 3.8;
      rawLean = compactShift * 1.0 + tiltComponent * 0.5;
      const deadzone = 0.08;
      if (Math.abs(rawLean) <= deadzone) {
        rawLean = 0;
      } else {
        rawLean =
          (Math.sign(rawLean) * (Math.abs(rawLean) - deadzone)) /
          (1 - deadzone);
      }
    } else {
      const leanSpan = Math.max(0.14, cal.torsoHeight * 0.85);
      rawLean =
        ((bodyCenterX - cal.centerX) / leanSpan) * 1.15 + torsoTilt * 3.0;
      const deadzone = 0.07;
      if (Math.abs(rawLean) <= deadzone) {
        rawLean = 0;
      } else {
        rawLean =
          (Math.sign(rawLean) * (Math.abs(rawLean) - deadzone)) /
          (1 - deadzone);
      }
    }
    const clampedLean = clamp(rawLean, -1, 1);
    const leanX = tracker.leanFilter.filter(clampedLean, now);

    // 0-Frame-Lag Instant Jump, Easy Ducking & Zero Phantom-Jumps
    const poseDtSec =
      tracker.prevPoseTimeMs > 0
        ? Math.min(0.15, Math.max(0.01, (now - tracker.prevPoseTimeMs) / 1000))
        : 0.033;
    tracker.prevPoseTimeMs = now;
    const hipVelY =
      tracker.prevHipY !== null ? (hipY - tracker.prevHipY) / poseDtSec : 0;
    const shoulderVelY =
      tracker.prevShoulderY !== null
        ? (shoulderY - tracker.prevShoulderY) / poseDtSec
        : 0;
    tracker.prevHipY = hipY;
    tracker.prevShoulderY = shoulderY;

    const standingNoseY =
      cal.standingNoseY ?? cal.standingShoulderY - cal.torsoHeight * 0.45;
    const noseDelta = nose.visibility >= 0.3 ? nose.y - standingNoseY : 0;
    const shoulderDelta = shoulderY - cal.standingShoulderY; // positive = lower (ducking), negative = higher (jumping)
    const hipDelta = hipY - cal.standingHipY;

    // Easy ducking: mild knee bend OR lowering head
    const duckShoulderThresh = cal.torsoHeight * 0.16;
    const duckHipThresh = cal.torsoHeight * 0.13;
    const duckNoseThresh = cal.torsoHeight * 0.18;
    const isDuckingPose =
      shoulderDelta > duckShoulderThresh ||
      hipDelta > duckHipThresh ||
      noseDelta > duckNoseThresh;

    const hipJumpThreshold = -cal.torsoHeight * 0.3;
    const shoulderJumpThreshold = -cal.torsoHeight * 0.28;

    // 0-frame-lag upward velocity trigger + strict AND-condition for sustained hold
    const instantJumpImpulse =
      hipVelY < -0.24 &&
      shoulderVelY < -0.2 &&
      hipDelta < -cal.torsoHeight * 0.12 &&
      shoulderDelta < -cal.torsoHeight * 0.1;
    const sustainedJumpHold =
      tracker.wasJumpingStance &&
      hipDelta < -cal.torsoHeight * 0.15 &&
      shoulderDelta < -cal.torsoHeight * 0.14;
    const jumpConditionMet =
      hipDelta < hipJumpThreshold && shoulderDelta < shoulderJumpThreshold;

    if (jumpConditionMet) {
      tracker.jumpConfirmFrames = Math.min(10, tracker.jumpConfirmFrames + 1);
    } else {
      tracker.jumpConfirmFrames = 0;
    }

    let stance: Stance = 'standing';
    let duckAmount = 0;
    let jumpHeight = 0;

    if (isDuckingPose && !instantJumpImpulse) {
      stance = 'ducking';
      tracker.jumpConfirmFrames = 0;
      tracker.wasJumpingStance = false;
      const dSh = (shoulderDelta - duckShoulderThresh) / (cal.torsoHeight * 0.32);
      const dHip = (hipDelta - duckHipThresh) / (cal.torsoHeight * 0.28);
      const dNose = (noseDelta - duckNoseThresh) / (cal.torsoHeight * 0.32);
      duckAmount = clamp(Math.max(dSh, dHip, dNose) + 0.35, 0.35, 1);
    } else if (
      instantJumpImpulse ||
      sustainedJumpHold ||
      (tracker.jumpConfirmFrames >= 2 &&
        (hipVelY < -0.06 || hipDelta < -cal.torsoHeight * 0.36))
    ) {
      stance = 'jumping';
      tracker.wasJumpingStance = true;
      jumpHeight = Math.min(
        1,
        (-Math.max(hipDelta, shoulderDelta) - cal.torsoHeight * 0.12) /
          (cal.torsoHeight * 0.35) +
          0.45
      );
    } else {
      tracker.wasJumpingStance = false;
    }

    // Arms spread check (both wrists wide outside shoulders)
    const shoulderWidth = Math.max(0.08, Math.abs(rSh.x - lSh.x));
    const wristSpan = Math.abs(rWri.x - lWri.x);
    const armsSpread = wristSpan > shoulderWidth * 2.3;

    // Strict Over-Head Hands-Up-Jump detection (requires both wrists clearly above head/nose!)
    const headRefY =
      nose.visibility >= 0.3
        ? nose.y - 0.06
        : shoulderY - Math.max(0.16, cal.torsoHeight * 0.72);
    const handsRaised =
      lWri.visibility >= 0.45 &&
      rWri.visibility >= 0.45 &&
      lWri.y < headRefY &&
      rWri.y < headRefY;

    // Slow standing baseline EMA adaptation so minor posture drift over time never causes phantom jumps
    if (
      tracker.calibration &&
      stance === 'standing' &&
      !handsRaised &&
      Math.abs(hipVelY) < 0.05
    ) {
      const emaAlpha = 0.008;
      tracker.calibration.standingShoulderY +=
        (shoulderY - tracker.calibration.standingShoulderY) * emaAlpha;
      tracker.calibration.standingHipY +=
        (hipY - tracker.calibration.standingHipY) * emaAlpha;
      if (nose.visibility >= 0.3) {
        const prevNose = tracker.calibration.standingNoseY ?? nose.y;
        tracker.calibration.standingNoseY =
          prevNose + (nose.y - prevNose) * emaAlpha;
      }
      tracker.calibration.torsoHeight = Math.max(
        0.12,
        tracker.calibration.standingHipY - tracker.calibration.standingShoulderY
      );
    }

    if (
      handsRaised &&
      !tracker.wasHandsRaised &&
      now >= tracker.handsJumpCooldownUntil
    ) {
      tracker.handsJumpCooldownUntil = now + HANDS_JUMP_COOLDOWN_MS;
      tracker.handsJumpActiveUntil = now + HANDS_JUMP_PULSE_MS;
    }
    tracker.wasHandsRaised = handsRaised;
    const handsRaisedJump = now < tracker.handsJumpActiveUntil;

    // Responsive DepthZ estimation (-1 back .. +1 forward)
    // Tuned so 1-2 comfortable steps forward or back smoothly covers the full -1.0..+1.0 chamber depth
    const baseShoulderW = Math.max(0.08, tracker.calibrationShoulderWidth);
    const currentScale = shoulderWidth * 0.55 + currentTorsoHeight * 0.45;
    const baseScale = baseShoulderW * 0.55 + cal.torsoHeight * 0.45;
    const scaleDelta = currentScale / Math.max(0.08, baseScale) - 1.0;
    const softDeadzone = 0.02;
    const adjustedDelta =
      Math.abs(scaleDelta) <= softDeadzone
        ? 0
        : scaleDelta - Math.sign(scaleDelta) * softDeadzone;
    const rawDepthZ = clamp(adjustedDelta * 4.8, -1, 1);
    const depthZ = clamp(tracker.depthZFilter.filter(rawDepthZ, now), -1, 1);

    // Silky Zero-G Arm Flap Impulse (0..1) — continuous, stutter-free dual-arm velocity integration
    const normTorso = Math.max(0.12, cal.torsoHeight);
    const leftWristRelY = (lWri.y - shoulderY) / normTorso;
    const rightWristRelY = (rWri.y - shoulderY) / normTorso;
    const flapDtSec =
      tracker.prevFlapTimeMs > 0
        ? Math.min(0.12, Math.max(0.008, (now - tracker.prevFlapTimeMs) / 1000))
        : 0.033;
    tracker.prevFlapTimeMs = now;

    const leftVis = lWri.visibility >= 0.3;
    const rightVis = rWri.visibility >= 0.3;
    let armImpulse = 0;
    let lVel = 0;
    let rVel = 0;

    if (leftVis && tracker.prevLeftWristRelY !== null) {
      lVel = (leftWristRelY - tracker.prevLeftWristRelY) / flapDtSec;
      if (lVel > 0.18) {
        armImpulse += lVel * 0.24;
      } else if (lVel < -0.22) {
        armImpulse += Math.abs(lVel) * 0.13;
      }
    }
    if (rightVis && tracker.prevRightWristRelY !== null) {
      rVel = (rightWristRelY - tracker.prevRightWristRelY) / flapDtSec;
      if (rVel > 0.18) {
        armImpulse += rVel * 0.24;
      } else if (rVel < -0.22) {
        armImpulse += Math.abs(rVel) * 0.13;
      }
    }

    // Synergy boost when both arms flap together smoothly
    if (leftVis && rightVis && lVel * rVel > 0 && armImpulse > 0) {
      armImpulse *= 1.25;
    }

    if (armImpulse > 0.01) {
      tracker.flapEnergy = Math.min(1, tracker.flapEnergy + Math.min(0.45, armImpulse * 0.45));
    } else {
      tracker.flapEnergy = Math.max(0, tracker.flapEnergy - flapDtSec * 1.15);
    }

    tracker.prevLeftWristRelY = leftVis ? leftWristRelY : null;
    tracker.prevRightWristRelY = rightVis ? rightWristRelY : null;
    const flapImpulse = clamp(tracker.flapFilter.filter(tracker.flapEnergy, now), 0, 1);

    // Rock-solid Forgiving Zero-G Hover (wide angle tolerance + 450ms grace hold timer)
    const rawHoverSpread =
      !handsRaised &&
      leftVis &&
      rightVis &&
      wristSpan > shoulderWidth * 1.65 &&
      Math.abs(lWri.y - shoulderY) < normTorso * 1.05 &&
      Math.abs(rWri.y - shoulderY) < normTorso * 1.05;

    if (rawHoverSpread) {
      tracker.hoverGraceUntil = now + HOVER_GRACE_MS;
    }
    const hoverSpread = rawHoverSpread || now < tracker.hoverGraceUntil;

    // --- INTUITIVE 3D SWIM DETECTOR (Raumknall) ---
    // 1) swimLiftY (0..1): BOTH synchronous AND alternating up/down arm swinging (treading water / flapping)
    const altSwingSpeed =
      (leftVis ? Math.abs(lVel) : 0) + (rightVis ? Math.abs(rVel) : 0);
    if (altSwingSpeed > 0.35 && !hoverSpread) {
      tracker.swimLiftEnergy = Math.min(
        1,
        tracker.swimLiftEnergy + Math.min(0.42, (altSwingSpeed - 0.3) * 0.24)
      );
    } else {
      tracker.swimLiftEnergy = Math.max(0, tracker.swimLiftEnergy - flapDtSec * 1.15);
    }
    const swimLiftY = clamp(
      Math.max(
        flapImpulse,
        tracker.swimLiftFilter.filter(tracker.swimLiftEnergy, now)
      ),
      0,
      1
    );

    // 2) swimThrustZ (-1..+1): Breaststroke pull -> forward (< 0); Reverse row -> backward (> 0)
    const wristSpanNorm = wristSpan / shoulderWidth;
    const avgShoulderZ = (lSh.z + rSh.z) * 0.5;
    const avgWristZRel = (lWri.z + rWri.z) * 0.5 - avgShoulderZ;

    if (
      leftVis &&
      rightVis &&
      tracker.prevWristSpanNorm !== null &&
      tracker.prevAvgWristZRel !== null
    ) {
      const spanVel = (wristSpanNorm - tracker.prevWristSpanNorm) / flapDtSec;
      const zVel = (avgWristZRel - tracker.prevAvgWristZRel) / flapDtSec;

      // Forward breaststroke: hands pull outward wide from in front of chest (spanVel > 0)
      if (spanVel > 0.55 && avgWristZRel < 0.08) {
        tracker.swimThrustEnergy = Math.max(
          -1,
          tracker.swimThrustEnergy - Math.min(0.48, spanVel * 0.16)
        );
      } else if (zVel > 0.35 && wristSpanNorm > 1.15) {
        tracker.swimThrustEnergy = Math.max(
          -1,
          tracker.swimThrustEnergy - Math.min(0.35, zVel * 0.22)
        );
      }

      // Backward reverse row: hands scoop inward together & push forward
      if (spanVel < -0.55 && wristSpanNorm > 0.7) {
        tracker.swimThrustEnergy = Math.min(
          1,
          tracker.swimThrustEnergy + Math.min(0.48, Math.abs(spanVel) * 0.16)
        );
      } else if (zVel < -0.35 && wristSpanNorm < 1.3) {
        tracker.swimThrustEnergy = Math.min(
          1,
          tracker.swimThrustEnergy + Math.min(0.35, Math.abs(zVel) * 0.22)
        );
      }
    }

    tracker.prevWristSpanNorm = leftVis && rightVis ? wristSpanNorm : null;
    tracker.prevAvgWristZRel = leftVis && rightVis ? avgWristZRel : null;
    tracker.swimThrustEnergy *= Math.exp(-flapDtSec * 2.3);
    if (Math.abs(tracker.swimThrustEnergy) < 0.015) {
      tracker.swimThrustEnergy = 0;
    }

    // Gentle step-depth assist blended with stroke thrust
    const depthAssist = Math.abs(depthZ) > 0.18 ? -depthZ * 0.32 : 0;
    const rawSwimThrust = clamp(tracker.swimThrustEnergy + depthAssist, -1, 1);
    const swimThrustZ = clamp(
      tracker.swimThrustFilter.filter(rawSwimThrust, now),
      -1,
      1
    );

    const swimState: SwimState = hoverSpread
      ? 'hovering'
      : duckAmount > 0.35
        ? 'diving'
        : swimLiftY > 0.12 || Math.abs(swimThrustZ) > 0.14
          ? 'swimming'
          : 'sinking';

    // --- STRICTLY P1 RIGHT-HAND-ONLY MENU CURSOR + START-POSITION ANCHOR SYNC ---
    const isMenuOwner = slot === 0;
    const rIdx = lm[LM.RIGHT_INDEX];
    const rPnk = lm[LM.RIGHT_PINKY];
    let rHandX = rWri.x * 0.5;
    let rHandY = rWri.y * 0.5;
    let rWeightSum = 0.5;
    if (rIdx && rIdx.visibility >= 0.35) {
      rHandX += rIdx.x * 0.25;
      rHandY += rIdx.y * 0.25;
      rWeightSum += 0.25;
    }
    if (rPnk && rPnk.visibility >= 0.35) {
      rHandX += rPnk.x * 0.25;
      rHandY += rPnk.y * 0.25;
      rWeightSum += 0.25;
    }
    rHandX /= rWeightSum;
    rHandY /= rWeightSum;

    const rightRaised =
      isMenuOwner && rWri.visibility >= 0.35 && rHandY < hipY + 0.08;

    let cursorActive = false;
    let cursorHand: 'left' | 'right' | 'none' = 'none';
    let targetCurX = tracker.state.cursor.x;
    let targetCurY = tracker.state.cursor.y;

    if (rightRaised) {
      cursorActive = true;
      cursorHand = 'right';
      tracker.handDroppedSinceMs = 0;

      const curDx = (rHandX - rSh.x) / normTorso;
      const curDy = (rHandY - rSh.y) / normTorso;

      // Bootstrap provisional anchor immediately on raise so cursor begins centered without jump
      if (!tracker.cursorAnchor || tracker.needsResyncOnRaise) {
        if (tracker.handSteadySinceMs === 0) {
          tracker.handSteadySinceMs = now;
          tracker.handSteadyRefDx = curDx;
          tracker.handSteadyRefDy = curDy;
          if (!tracker.cursorAnchor) {
            tracker.cursorAnchor = { dx: curDx, dy: curDy };
          }
        } else {
          const drift = Math.hypot(
            curDx - tracker.handSteadyRefDx,
            curDy - tracker.handSteadyRefDy
          );
          if (drift > 0.22) {
            tracker.handSteadySinceMs = now;
            tracker.handSteadyRefDx = curDx;
            tracker.handSteadyRefDy = curDy;
          } else if (now - tracker.handSteadySinceMs >= 450) {
            tracker.cursorAnchor = {
              dx: (tracker.handSteadyRefDx + curDx) * 0.5,
              dy: (tracker.handSteadyRefDy + curDy) * 0.5,
            };
            tracker.cursorSynced = true;
            tracker.needsResyncOnRaise = false;
          }
        }
      }

      const anchor = tracker.cursorAnchor ?? { dx: curDx, dy: curDy };
      const relX = (curDx - anchor.dx) / 1.25;
      const relY = (curDy - anchor.dy) / 0.95;
      targetCurX = clamp(0.5 + relX * 0.48, 0.02, 0.98);
      targetCurY = clamp(0.5 + relY * 0.48, 0.02, 0.98);
    } else {
      tracker.handSteadySinceMs = 0;
      if (tracker.handDroppedSinceMs === 0) {
        tracker.handDroppedSinceMs = now;
      } else if (now - tracker.handDroppedSinceMs >= 450) {
        // Dropping the right hand comfortably resets anchor for next raise
        tracker.needsResyncOnRaise = true;
      }
      if (!isMenuOwner) {
        targetCurX = 0.5;
        targetCurY = 0.5;
      }
    }

    const curX = isMenuOwner
      ? tracker.cursorXFilter.filter(targetCurX, now)
      : 0.5;
    const curY = isMenuOwner
      ? tracker.cursorYFilter.filter(targetCurY, now)
      : 0.5;

    // Kinect-style Pause Gesture: left arm angled down-left at ~45 deg while right arm relaxed
    // (Does not conflict with both-hands-up jump!)
    const pauseGestureActive =
      !handsRaised &&
      lWri.visibility > 0.5 &&
      lWri.x < lSh.x - shoulderWidth * 1.15 &&
      lWri.y > lSh.y + 0.05 &&
      lWri.y < hipY + 0.12 &&
      (!rightRaised || rWri.y > hipY - 0.02);

    // Allow touch swipe override for P1 even while camera mode is active
    let finalLeanX = leanX;
    let finalStance = stance;
    let finalJumpHeight = jumpHeight;
    let finalDuckAmount = duckAmount;

    if (slot === 0) {
      const touchOverrideActive = now < this.touchOverrideUntil;
      if (touchOverrideActive) {
        finalLeanX = tracker.leanFilter.filter(this.touchLane * 0.92, now);
      }
      if (now < tracker.demoDuckUntil) {
        finalStance = 'ducking';
        finalDuckAmount = 1;
        finalJumpHeight = 0;
      } else if (now < tracker.demoJumpUntil) {
        finalStance = 'jumping';
        finalJumpHeight = 1;
        finalDuckAmount = 0;
      }
    }

    // 5-Point Body Tracking mapped cleanly to -1..1 X (relative to player's calibrated zone) & 0..1 Y
    const xGain = this.playerMode === 2 ? 3.4 : 2.15;
    const refCenterX = cal.centerX;
    const zoneEval = this.evaluateZone(slot, bodyCenterX);

    tracker.state = {
      playerIndex: slot,
      detected: true,
      demoMode: false,
      landmarks: lm,
      leanX: finalLeanX,
      stance: finalStance,
      jumpHeight: finalJumpHeight,
      duckAmount: finalDuckAmount,
      armsSpread,
      handsRaised,
      handsRaisedJump,
      cursor: {
        active: cursorActive,
        x: curX,
        y: curY,
        hand: cursorHand,
      },
      cursorSynced: isMenuOwner ? tracker.cursorSynced : false,
      cursorAnchor: isMenuOwner ? tracker.cursorAnchor : null,
      pauseGestureActive,
      head: this.toBodyPoint(nose, refCenterX, xGain),
      leftHand: this.toBodyPoint(lWri, refCenterX, xGain),
      rightHand: this.toBodyPoint(rWri, refCenterX, xGain),
      leftFoot: this.toBodyPoint(lAnk, refCenterX, xGain),
      rightFoot: this.toBodyPoint(rAnk, refCenterX, xGain),
      depthZ,
      flapImpulse,
      hoverSpread,
      swimThrustZ,
      swimLiftY,
      swimState,
      zoneStatus: zoneEval.status,
      zoneMessage: zoneEval.message,
      trackingFps: this.trackingFps,
    };
  }

  private emit(): void {
    const p1State = this.slots[0].state;
    for (const cb of this.listeners) {
      cb(p1State);
    }
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    const isRepeat = this.demoKeys.has(e.code);
    this.demoKeys.add(e.code);
    const now = performance.now();

    if (this.playerMode === 2) {
      // P1 jump / flap impulse
      if (e.code === 'KeyW' || e.code === 'Space') {
        this.slots[0].demoJumpUntil = now + 480;
        if (!isRepeat && e.code === 'Space') {
          this.slots[0].demoFlapEnergy = Math.min(1, this.slots[0].demoFlapEnergy + 0.65);
        }
      }
      // P2 jump / flap impulse
      if (e.code === 'ArrowUp' || e.code === 'Enter' || e.code === 'ShiftRight') {
        this.slots[1].demoJumpUntil = now + 480;
        if (!isRepeat && (e.code === 'Enter' || e.code === 'ShiftRight')) {
          this.slots[1].demoFlapEnergy = Math.min(1, this.slots[1].demoFlapEnergy + 0.65);
        }
      }
    } else {
      // 1P mode: both WASD and Arrows + Space control P1
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
        this.slots[0].demoJumpUntil = now + 480;
        if (!isRepeat && e.code === 'Space') {
          this.slots[0].demoFlapEnergy = Math.min(1, this.slots[0].demoFlapEnergy + 0.65);
        }
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.demoKeys.delete(e.code);
  };

  private handleMouseMove = (e: MouseEvent) => {
    this.demoMouse = {
      x: clamp(e.clientX / window.innerWidth, 0.02, 0.98),
      y: clamp(e.clientY / window.innerHeight, 0.02, 0.98),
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
      this.slots[0].demoDuckUntil = 0;
      this.slots[0].demoJumpUntil = now + 580;
    } else if (direction === 'down') {
      this.slots[0].demoJumpUntil = 0;
      this.slots[0].demoDuckUntil = now + 720;
    }
  }

  public resetTouchLane(): void {
    this.touchLane = 0;
    this.slots[0].demoJumpUntil = 0;
    this.slots[0].demoDuckUntil = 0;
    this.slots[1].demoJumpUntil = 0;
    this.slots[1].demoDuckUntil = 0;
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
    if (this.demoListenersAttached) return;
    this.demoListenersAttached = true;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
  }

  private detachDemoListeners(): void {
    if (!this.demoListenersAttached) return;
    this.demoListenersAttached = false;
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
