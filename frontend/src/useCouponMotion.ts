import { useEffect, useState } from "react";
import { COUNT_UP_MS, countedBps, rateStep, stepAnnouncement, type RateStep } from "./rateMotion";
import { usePrefersReducedMotion } from "./usePrefersReducedMotion";

interface MotionState {
  rate: number | null;
  display: number | null;
  stepping: boolean;
  from: number;
  to: number;
  announcement: string;
}

export interface CouponMotion {
  display: number | null;
  stepping: boolean;
  announcement: string;
}

function holdState(rate: number | null, announcement: string): MotionState {
  return {
    rate,
    display: rate,
    stepping: false,
    from: rate ?? 0,
    to: rate ?? 0,
    announcement,
  };
}

function stepState(
  rate: number,
  step: Extract<RateStep, { kind: "step-up" }>,
  reduced: boolean,
  announcement: string,
): MotionState {
  return {
    rate,
    display: reduced ? step.to : step.from,
    stepping: !reduced,
    from: step.from,
    to: step.to,
    announcement,
  };
}

/**
 * Counts the coupon figure only when `rate` rises.
 * The announced string is the settled rate, so the in-between integers stay quiet.
 */
export function useCouponMotion(rate: number | null): CouponMotion {
  const reduced = usePrefersReducedMotion();
  const [state, setState] = useState<MotionState>(() => holdState(rate, ""));

  if (rate !== state.rate) {
    if (rate === null) {
      setState(holdState(null, state.announcement));
    } else {
      const step = rateStep(state.rate, rate);
      if (step.kind === "hold") {
        setState(holdState(rate, state.announcement));
      } else {
        setState(stepState(rate, step, reduced, stepAnnouncement(step) ?? state.announcement));
      }
    }
  }

  useEffect(() => {
    if (!reduced) {
      return undefined;
    }
    setState((current) => {
      if (!current.stepping) {
        return current;
      }
      return { ...current, display: current.to, stepping: false };
    });
    return undefined;
  }, [reduced]);

  useEffect(() => {
    if (!state.stepping) {
      return undefined;
    }
    const from = state.from;
    const to = state.to;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / COUNT_UP_MS);
      const display = countedBps(from, to, t);
      const done = t >= 1;
      setState((current) => {
        if (current.from !== from || current.to !== to || !current.stepping) {
          return current;
        }
        if (current.display === display && !done) {
          return current;
        }
        return { ...current, display, stepping: !done };
      });
      if (!done) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [state.stepping, state.from, state.to]);

  return {
    display: state.display,
    stepping: state.stepping,
    announcement: state.announcement,
  };
}
