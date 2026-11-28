import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface UseSmartPickOptions {
  /** Ordered list of currently visible selectable IDs for contiguous range interpolation */
  orderedIds: string[];
  /** Optional key that resets active drag/long-press cleanly when switching lists/tabs */
  scopeKey?: string;
}

export function useSmartPick({ orderedIds, scopeKey }: UseSmartPickOptions) {
  const [pickMode, setPickMode] = useState(false);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [isDraggingPick, setIsDraggingPick] = useState(false);

  const orderedIdsRef = useRef<string[]>(orderedIds);
  orderedIdsRef.current = orderedIds;

  const pickedSet = useMemo(() => new Set(pickedIds), [pickedIds]);
  const pickedSetRef = useRef<Set<string>>(pickedSet);
  pickedSetRef.current = pickedSet;

  const isDraggingPickRef = useRef(false);
  const dragStateRef = useRef<{
    anchorIdx: number;
    op: 'select' | 'deselect';
    baseSet: Set<string>;
    scrollEl: HTMLElement | null;
    lastX: number;
    lastY: number;
  } | null>(null);

  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{
    id: string;
    x: number;
    y: number;
    targetEl: HTMLElement | null;
  } | null>(null);
  const suppressNextClickRef = useRef(false);
  const autoScrollRafRef = useRef<number | null>(null);

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  // Prune IDs that no longer exist in current scope when scope changes?
  // Wait: keep selection if user searches/scrolls inside same workspace,
  // only cancel any active finger-drag when scopeKey changes.
  useEffect(() => {
    clearLongPress();
    stopAutoScroll();
    isDraggingPickRef.current = false;
    dragStateRef.current = null;
    setIsDraggingPick(false);
  }, [scopeKey, clearLongPress, stopAutoScroll]);

  const findScrollableParent = (el: HTMLElement | null): HTMLElement | null => {
    let cur = el;
    while (cur && cur !== document.body) {
      const style = window.getComputedStyle(cur);
      const canScrollY =
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        cur.scrollHeight > cur.clientHeight + 4;
      if (canScrollY) return cur;
      cur = cur.parentElement;
    }
    return null;
  };

  const applyRangeAtIndex = useCallback((hitIdx: number) => {
    const drag = dragStateRef.current;
    const ids = orderedIdsRef.current;
    if (!drag || hitIdx < 0 || hitIdx >= ids.length) return;

    const lo = Math.min(drag.anchorIdx, hitIdx);
    const hi = Math.max(drag.anchorIdx, hitIdx);
    const next = new Set(drag.baseSet);
    for (let i = lo; i <= hi; i += 1) {
      const id = ids[i];
      if (!id) continue;
      if (drag.op === 'select') {
        next.add(id);
      } else {
        next.delete(id);
      }
    }
    setPickedIds(Array.from(next));
  }, []);

  const hitTestPickIndex = useCallback((clientX: number, clientY: number): number => {
    const ids = orderedIdsRef.current;
    if (ids.length === 0) return -1;

    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const rowEl = el?.closest('[data-pick-id]') as HTMLElement | null;
    if (rowEl) {
      const id = rowEl.getAttribute('data-pick-id');
      if (id) {
        const idx = ids.indexOf(id);
        if (idx >= 0) return idx;
      }
    }

    // Fallback: clamp to nearest visible row vertically inside the active scroll container
    const allRowEls = document.querySelectorAll<HTMLElement>('[data-pick-id]');
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < allRowEls.length; i += 1) {
      const candidate = allRowEls[i];
      const rect = candidate.getBoundingClientRect();
      if (rect.height <= 0) continue;
      const dist =
        clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
      if (dist < bestDist) {
        const id = candidate.getAttribute('data-pick-id');
        const idx = id ? ids.indexOf(id) : -1;
        if (idx >= 0) {
          bestDist = dist;
          bestIdx = idx;
        }
      }
    }
    return bestDist <= 72 ? bestIdx : -1;
  }, []);

  const startAutoScrollLoop = useCallback(() => {
    if (autoScrollRafRef.current !== null) return;
    const step = () => {
      const drag = dragStateRef.current;
      if (!isDraggingPickRef.current || !drag?.scrollEl) {
        autoScrollRafRef.current = null;
        return;
      }
      const rect = drag.scrollEl.getBoundingClientRect();
      const topThreshold = rect.top + 56;
      const bottomThreshold = rect.bottom - 68;
      let delta = 0;
      if (drag.lastY < topThreshold) {
        const strength = Math.min(1, (topThreshold - drag.lastY) / 56);
        delta = -Math.round(4 + strength * 11);
      } else if (drag.lastY > bottomThreshold) {
        const strength = Math.min(1, (drag.lastY - bottomThreshold) / 68);
        delta = Math.round(4 + strength * 11);
      }

      if (delta !== 0) {
        const before = drag.scrollEl.scrollTop;
        drag.scrollEl.scrollTop = before + delta;
        if (drag.scrollEl.scrollTop !== before) {
          const hitIdx = hitTestPickIndex(drag.lastX, drag.lastY);
          if (hitIdx >= 0) applyRangeAtIndex(hitIdx);
        }
      }
      autoScrollRafRef.current = requestAnimationFrame(step);
    };
    autoScrollRafRef.current = requestAnimationFrame(step);
  }, [applyRangeAtIndex, hitTestPickIndex]);

  const beginDragAtId = useCallback(
    (id: string, clientX: number, clientY: number, sourceEl: HTMLElement | null) => {
      const ids = orderedIdsRef.current;
      const anchorIdx = ids.indexOf(id);
      if (anchorIdx < 0) return;

      const baseSet = new Set(pickedSetRef.current);
      const op: 'select' | 'deselect' = baseSet.has(id) ? 'deselect' : 'select';
      const scrollEl = findScrollableParent(sourceEl);

      dragStateRef.current = {
        anchorIdx,
        op,
        baseSet,
        scrollEl,
        lastX: clientX,
        lastY: clientY,
      };
      isDraggingPickRef.current = true;
      suppressNextClickRef.current = true;
      setPickMode(true);
      setIsDraggingPick(true);
      applyRangeAtIndex(anchorIdx);
      startAutoScrollLoop();
    },
    [applyRangeAtIndex, startAutoScrollLoop]
  );

  const endDrag = useCallback(() => {
    clearLongPress();
    stopAutoScroll();
    if (isDraggingPickRef.current) {
      isDraggingPickRef.current = false;
      dragStateRef.current = null;
      setIsDraggingPick(false);
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 220);
    }
  }, [clearLongPress, stopAutoScroll]);

  // Global non-passive touchmove + mousemove listeners during active drag-picking
  useEffect(() => {
    const onTouchMove = (e: TouchEvent) => {
      if (longPressStartRef.current && e.touches.length === 1 && !isDraggingPickRef.current) {
        const t = e.touches[0];
        const dx = Math.abs(t.clientX - longPressStartRef.current.x);
        const dy = Math.abs(t.clientY - longPressStartRef.current.y);
        if (dx > 8 || dy > 8) {
          clearLongPress();
        }
      }
      if (!isDraggingPickRef.current || e.touches.length === 0) return;
      if (e.cancelable) e.preventDefault();
      const t = e.touches[0];
      if (dragStateRef.current) {
        dragStateRef.current.lastX = t.clientX;
        dragStateRef.current.lastY = t.clientY;
      }
      const hitIdx = hitTestPickIndex(t.clientX, t.clientY);
      if (hitIdx >= 0) applyRangeAtIndex(hitIdx);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (longPressStartRef.current && !isDraggingPickRef.current) {
        const dx = Math.abs(e.clientX - longPressStartRef.current.x);
        const dy = Math.abs(e.clientY - longPressStartRef.current.y);
        if (dx > 8 || dy > 8) {
          clearLongPress();
        }
      }
      if (!isDraggingPickRef.current) return;
      if (dragStateRef.current) {
        dragStateRef.current.lastX = e.clientX;
        dragStateRef.current.lastY = e.clientY;
      }
      const hitIdx = hitTestPickIndex(e.clientX, e.clientY);
      if (hitIdx >= 0) applyRangeAtIndex(hitIdx);
    };

    const onEnd = () => endDrag();

    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
    window.addEventListener('mouseup', onEnd);
    return () => {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
      window.removeEventListener('mouseup', onEnd);
    };
  }, [applyRangeAtIndex, clearLongPress, endDrag, hitTestPickIndex]);

  const togglePicked = useCallback((id: string) => {
    setPickedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const togglePickMode = useCallback(() => {
    setPickMode((prev) => {
      const next = !prev;
      if (!next) {
        setPickedIds([]);
      }
      return next;
    });
  }, []);

  const exitPickMode = useCallback(() => {
    clearLongPress();
    stopAutoScroll();
    isDraggingPickRef.current = false;
    dragStateRef.current = null;
    setIsDraggingPick(false);
    setPickMode(false);
    setPickedIds([]);
  }, [clearLongPress, stopAutoScroll]);

  const selectAllVisible = useCallback(() => {
    setPickMode(true);
    setPickedIds((prev) => {
      const next = new Set(prev);
      for (const id of orderedIdsRef.current) next.add(id);
      return Array.from(next);
    });
  }, []);

  const deselectAll = useCallback(() => {
    setPickedIds([]);
  }, []);

  /** Touch/mouse handlers for the dedicated left Check Rail (drag immediately without long-press) */
  const handleRailTouchStart = useCallback(
    (id: string, e: React.TouchEvent<HTMLElement>) => {
      if (e.touches.length !== 1) return;
      e.stopPropagation();
      const t = e.touches[0];
      beginDragAtId(id, t.clientX, t.clientY, e.currentTarget);
    },
    [beginDragAtId]
  );

  const handleRailMouseDown = useCallback(
    (id: string, e: React.MouseEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      beginDragAtId(id, e.clientX, e.clientY, e.currentTarget);
    },
    [beginDragAtId]
  );

  /** Long-press handlers for any row body (press 300ms + slide finger to pick a dozen items!) */
  const handleRowTouchStart = useCallback(
    (id: string, e: React.TouchEvent<HTMLElement>) => {
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-pick-rail="true"], button[data-no-longpress="true"]')) {
        return;
      }
      const t = e.touches[0];
      const currentEl = e.currentTarget;
      clearLongPress();
      longPressStartRef.current = {
        id,
        x: t.clientX,
        y: t.clientY,
        targetEl: currentEl,
      };
      longPressTimerRef.current = window.setTimeout(() => {
        const pending = longPressStartRef.current;
        if (!pending || pending.id !== id) return;
        longPressTimerRef.current = null;
        longPressStartRef.current = null;
        try {
          navigator.vibrate?.(18);
        } catch {
          // ignore unsupported vibration
        }
        beginDragAtId(id, pending.x, pending.y, pending.targetEl);
      }, 300);
    },
    [beginDragAtId, clearLongPress]
  );

  const handleRowTouchEnd = useCallback(() => {
    clearLongPress();
  }, [clearLongPress]);

  return {
    pickMode,
    pickedIds,
    pickedSet,
    isDraggingPick,
    isDraggingPickRef,
    suppressNextClickRef,
    togglePickMode,
    exitPickMode,
    togglePicked,
    selectAllVisible,
    deselectAll,
    handleRailTouchStart,
    handleRailMouseDown,
    handleRowTouchStart,
    handleRowTouchEnd,
    setPickedIds,
  };
}
