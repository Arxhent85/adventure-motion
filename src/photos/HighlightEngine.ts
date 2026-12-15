import {
  getDisciplineInfo,
  type HighlightPhoto,
  type PlayableDisciplineId,
} from '../types/game';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';

/**
 * Captures candid Polaroid-style action snapshots from the live camera
 * (or renders a stylized demo snapshot when in demo mode) at peak gameplay moments.
 */
class HighlightEngine {
  private photos: HighlightPhoto[] = [];
  private canvas: HTMLCanvasElement | null = null;
  private lastCaptureAt = 0;
  private activeDiscipline: PlayableDisciplineId = 'reflex-ridge';

  public setDiscipline(discipline: PlayableDisciplineId): void {
    this.activeDiscipline = discipline;
  }

  public reset(discipline?: PlayableDisciplineId): void {
    this.photos = [];
    this.lastCaptureAt = 0;
    if (discipline) {
      this.activeDiscipline = discipline;
    }
  }

  public getPhotos(): HighlightPhoto[] {
    return [...this.photos];
  }

  private inferDisciplineFromText(
    caption: string,
    badgeText: string
  ): PlayableDisciplineId | null {
    const combined = `${caption} ${badgeText}`.toLowerCase();
    if (
      combined.includes('river rush') ||
      combined.includes('wasserfall') ||
      combined.includes('raft') ||
      combined.includes('floß') ||
      combined.includes('strom')
    ) {
      return 'river-rush';
    }
    if (combined.includes('reflex ridge') || combined.includes('lore')) {
      return 'reflex-ridge';
    }
    return null;
  }

  public captureMoment(
    caption: string,
    badgeText: string,
    scoreAtMoment: number,
    minCooldownMs = 6000,
    discipline?: PlayableDisciplineId
  ): HighlightPhoto | null {
    const now = Date.now();
    if (this.photos.length >= 4 || now - this.lastCaptureAt < minCooldownMs) {
      return null;
    }
    this.lastCaptureAt = now;

    const resolvedDiscipline: PlayableDisciplineId =
      discipline ??
      this.inferDisciplineFromText(caption, badgeText) ??
      this.activeDiscipline;
    const disciplineInfo = getDisciplineInfo(resolvedDiscipline);
    const isRiver = resolvedDiscipline === 'river-rush';

    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = 640;
      this.canvas.height = 480;
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return null;

    const w = this.canvas.width;
    const h = this.canvas.height;

    // Polaroid outer background
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    // Photo frame inset
    const padX = 24;
    const padTop = 24;
    const photoW = w - padX * 2;
    const photoH = 348;

    const video = poseEngine.getVideoElement();
    if (video && video.readyState >= 2 && !poseEngine.isDemoMode()) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(padX, padTop, photoW, photoH, 12);
      ctx.clip();

      if (poseEngine.getFacing() === 'user') {
        ctx.translate(padX + photoW, padTop);
        ctx.scale(-1, 1);
        ctx.drawImage(video, 0, 0, photoW, photoH);
      } else {
        ctx.drawImage(video, padX, padTop, photoW, photoH);
      }
      ctx.restore();
    } else {
      // Stylized Adventure Poster fallback for Demo Mode
      const grad = ctx.createLinearGradient(padX, padTop, padX + photoW, padTop + photoH);
      if (isRiver) {
        grad.addColorStop(0, '#082f49');
        grad.addColorStop(0.5, '#0e7490');
        grad.addColorStop(1, '#0f766e');
      } else {
        grad.addColorStop(0, '#0f293a');
        grad.addColorStop(0.5, '#134e4a');
        grad.addColorStop(1, '#365314');
      }
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(padX, padTop, photoW, photoH, 12);
      ctx.fillStyle = grad;
      ctx.fill();

      // Sunburst & silhouette
      ctx.fillStyle = isRiver
        ? 'rgba(34, 211, 238, 0.22)'
        : 'rgba(190, 242, 100, 0.2)';
      ctx.beginPath();
      ctx.arc(w / 2, padTop + photoH * 0.45, 95, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isRiver ? '#cffafe' : '#ecfccb';
      ctx.font = 'bold 34px Outfit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ACTION SNAPSHOT!', w / 2, padTop + photoH * 0.44);
      ctx.font = '600 20px Outfit, sans-serif';
      ctx.fillStyle = isRiver ? '#67e8f9' : '#bef264';
      ctx.fillText('Demo-Modus (Mit Kamera erscheint hier dein Live-Foto)', w / 2, padTop + photoH * 0.56);
      ctx.restore();
    }

    // Adventure badge ribbon top-left
    ctx.save();
    ctx.fillStyle = disciplineInfo.badgeColor;
    ctx.beginPath();
    ctx.roundRect(padX + 14, padTop + 14, 195, 38, 19);
    ctx.fill();
    ctx.fillStyle = '#09111a';
    ctx.font = '800 17px Outfit, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`★ ${badgeText.toUpperCase()}`, padX + 28, padTop + 39);
    ctx.restore();

    // Score pill top-right
    ctx.save();
    ctx.fillStyle = 'rgba(9, 17, 26, 0.84)';
    ctx.beginPath();
    ctx.roundRect(padX + photoW - 150, padTop + 14, 136, 38, 19);
    ctx.fill();
    ctx.fillStyle = '#facc15';
    ctx.font = '800 18px Outfit, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${scoreAtMoment} PTS`, padX + photoW - 28, padTop + 39);
    ctx.restore();

    // Polaroid bottom caption
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 26px Fredoka, Outfit, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(caption, padX + 6, h - 54);

    ctx.fillStyle = '#64748b';
    ctx.font = '600 15px Outfit, sans-serif';
    ctx.fillText(
      `ADVENTURE MOTION • ${disciplineInfo.title.toUpperCase()}`,
      padX + 6,
      h - 24
    );

    const photo: HighlightPhoto = {
      id: `snap-${now}-${this.photos.length}`,
      dataUrl: this.canvas.toDataURL('image/jpeg', 0.88),
      caption,
      badgeText,
      timestamp: now,
      scoreAtMoment,
      discipline: resolvedDiscipline,
    };

    this.photos.push(photo);
    soundEngine.playShutter();
    return photo;
  }

  public async shareOrDownload(photo: HighlightPhoto): Promise<void> {
    const disciplineTitle = getDisciplineInfo(
      photo.discipline ?? this.activeDiscipline
    ).title;

    try {
      const res = await fetch(photo.dataUrl);
      const blob = await res.blob();
      const file = new File([blob], `adventure-motion-${photo.id}.jpg`, {
        type: 'image/jpeg',
      });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: 'Adventure Motion Highlight!',
          text: `${photo.caption} — ${photo.scoreAtMoment} Punkte in ${disciplineTitle}!`,
          files: [file],
        });
        return;
      }
    } catch {
      // Fallback to download if share canceled or unsupported
    }

    const a = document.createElement('a');
    a.href = photo.dataUrl;
    a.download = `adventure-motion-${photo.id}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

export const highlightEngine = new HighlightEngine();
