import { useRef, type PointerEvent, type MouseEvent } from "react";

type Gesture = {
  id: number;
  x: number;
  y: number;
  start: number;
  release: string;
  axis?: "x" | "y";
};

export function useArtworkSwipe(release: string, move: (step: number) => void) {
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);

  function reset(stage: HTMLElement) {
    gesture.current = null;
    stage.style.removeProperty("--drag");
    stage.removeAttribute("data-dragging");
  }

  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || event.button !== 0) {
        suppressClick.current = true;
        reset(event.currentTarget);
        return;
      }
      suppressClick.current = false;
      gesture.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        start: event.timeStamp,
        release,
      };
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const g = gesture.current;
      if (!g || event.pointerId !== g.id) return;
      if (event.pointerType === "mouse" && !event.buttons) {
        reset(event.currentTarget);
        return;
      }
      const dx = event.clientX - g.x;
      const dy = event.clientY - g.y;
      if (!g.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        suppressClick.current = true;
        g.axis = Math.abs(dx) > Math.abs(dy) * 1.25 ? "x" : "y";
        if (
          g.axis === "x" &&
          !event.currentTarget.hasPointerCapture(event.pointerId) &&
          event.buttons
        )
          event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (g.axis === "x") {
        event.currentTarget.dataset.dragging = "";
        event.currentTarget.style.setProperty(
          "--drag",
          Math.max(-88, Math.min(88, dx * 0.6)) + "px",
        );
      }
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const g = gesture.current;
      if (!g || event.pointerId !== g.id) return;
      reset(event.currentTarget);
      const dx = event.clientX - g.x;
      const dy = event.clientY - g.y;
      const distance = Math.abs(dx);
      if (g.release !== release || Math.max(distance, Math.abs(dy)) >= 8)
        suppressClick.current = true;
      const flick =
        distance >= 26 &&
        distance / Math.max(1, event.timeStamp - g.start) >= 0.5;
      if (
        g.release === release &&
        g.axis !== "y" &&
        distance > Math.abs(dy) * 1.25 &&
        (distance >= 52 || flick)
      )
        move(dx < 0 ? 1 : -1);
    },
    onPointerCancel(event: PointerEvent<HTMLDivElement>) {
      suppressClick.current = true;
      reset(event.currentTarget);
    },
    onClickCapture(event: MouseEvent<HTMLDivElement>) {
      // Keyboard and assistive technology activation has no pointer sequence.
      if (event.detail && suppressClick.current) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}
