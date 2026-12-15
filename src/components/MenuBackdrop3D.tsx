import React, { useEffect, useRef } from 'react';
import type { AvatarPreset, PlayableDisciplineId } from '../types/game';
import { BasecampScene, type BasecampMode } from '../three/BasecampScene';

export type MenuBackdropMode = BasecampMode;

export interface MenuBackdrop3DProps {
  mode: MenuBackdropMode;
  avatarPreset: AvatarPreset;
  selectedDiscipline?: PlayableDisciplineId;
  celebrating?: boolean;
  className?: string;
}

export const MenuBackdrop3D: React.FC<MenuBackdrop3DProps> = ({
  mode,
  avatarPreset,
  selectedDiscipline,
  celebrating = false,
  className = 'fixed inset-0 z-0 pointer-events-none',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<BasecampScene | null>(null);

  // Mount BasecampScene once and dispose cleanly on unmount (e.g. entering gameplay)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const basecamp = new BasecampScene(
      container,
      mode,
      avatarPreset,
      selectedDiscipline,
      celebrating
    );
    sceneRef.current = basecamp;

    return () => {
      basecamp.dispose();
      sceneRef.current = null;
    };
    // Intentionally mount once; subsequent prop changes update via lightweight setters below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    sceneRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    sceneRef.current?.setAvatarPreset(avatarPreset);
  }, [avatarPreset]);

  useEffect(() => {
    sceneRef.current?.setDiscipline(selectedDiscipline);
  }, [selectedDiscipline]);

  useEffect(() => {
    sceneRef.current?.setCelebrating(celebrating);
  }, [celebrating]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={className}
    />
  );
};

export default MenuBackdrop3D;
