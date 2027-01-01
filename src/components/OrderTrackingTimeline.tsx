import React from 'react';
import {AnimatePresence, motion, useReducedMotion} from 'framer-motion';
import {Check, Radio} from 'lucide-react';

export interface TimelineStageItem {
  key: string;
  label: string;
  completed: boolean;
  active: boolean;
}

interface OrderTrackingTimelineProps {
  stages: TimelineStageItem[];
  variant: 'dine_in' | 'online';
  testId?: string;
}

const TIMELINE_SPRING = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 26,
  mass: 0.75,
};

export const OrderTrackingTimeline: React.FC<OrderTrackingTimelineProps> = ({
  stages,
  variant,
  testId,
}) => {
  const shouldReduceMotion = useReducedMotion();

  const isAllDone = stages.length > 0 && stages.every((st) => st.completed);
  const firstIncompleteIndex = stages.findIndex((st) => !st.completed);
  const activeIndex =
    isAllDone
      ? stages.length - 1
      : firstIncompleteIndex >= 0
        ? firstIncompleteIndex
        : stages.findIndex((st) => st.active);
  const focusIndex = activeIndex >= 0 ? activeIndex : 0;
  const activeStage = stages[focusIndex];

  const progressRatio =
    stages.length <= 1
      ? 1
      : variant === 'dine_in'
        ? Math.min(1, Math.max(0, focusIndex / (stages.length - 1)))
        : Math.min(1, Math.max(0, isAllDone ? 1 : (focusIndex + 0.5) / stages.length));

  return (
    <div data-testid={testId} className="space-y-3">
      {/* Live Stage Callout Banner */}
      {activeStage && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-stone-50/90 px-3 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center">
              {!isAllDone && !shouldReduceMotion && (
                <motion.span
                  aria-hidden="true"
                  className="absolute inline-flex h-full w-full rounded-full bg-amber-400"
                  animate={{scale: [1, 2.2, 1], opacity: [0.8, 0, 0.8]}}
                  transition={{duration: 1.8, repeat: Infinity, ease: 'easeInOut'}}
                />
              )}
              <span
                className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                  isAllDone
                    ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                    : 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.75)]'
                }`}
              />
            </span>
            <AnimatePresence mode="wait">
              <motion.span
                key={`${activeStage.key}-${isAllDone ? 'done' : 'live'}`}
                initial={shouldReduceMotion ? false : {opacity: 0, y: 6}}
                animate={{opacity: 1, y: 0}}
                exit={shouldReduceMotion ? undefined : {opacity: 0, y: -6}}
                transition={TIMELINE_SPRING}
                className="text-xs font-extrabold text-stone-900 truncate"
              >
                {isAllDone ? `Order ${activeStage.label}` : `Live · ${activeStage.label}`}
              </motion.span>
            </AnimatePresence>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide shrink-0 ${
              isAllDone
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-800'
            }`}
          >
            {isAllDone ? (
              <>
                <Check className="w-3 h-3" />
                <span>Done</span>
              </>
            ) : (
              <>
                <Radio className="w-3 h-3" />
                <span>{Math.max(1, focusIndex + 1)}/{stages.length}</span>
              </>
            )}
          </span>
        </div>
      )}

      {/* Animated Progress Track + Glowing Step Nodes */}
      {variant === 'dine_in' ? (
        <div className="relative pt-1 pb-0.5">
          {/* Background track aligned with circle centers */}
          <div className="absolute left-[16.666%] right-[16.666%] top-[18px] h-1.5 rounded-full bg-stone-200 overflow-hidden">
            <motion.div
              className="h-full w-full origin-left rounded-full bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.5)]"
              initial={{scaleX: 0}}
              animate={{scaleX: progressRatio}}
              transition={shouldReduceMotion ? {duration: 0} : TIMELINE_SPRING}
            />
          </div>

          <div className="relative grid grid-cols-3 gap-2">
            {stages.map((st, idx) => {
              const isCurrent = !isAllDone && !st.completed && idx === focusIndex;
              return (
                <motion.div
                  key={st.key}
                  initial={shouldReduceMotion ? false : {opacity: 0, y: 8}}
                  animate={{opacity: 1, y: isCurrent ? -1 : 0}}
                  transition={{...TIMELINE_SPRING, delay: shouldReduceMotion ? 0 : idx * 0.05}}
                  className="flex flex-col items-center gap-1.5 text-center min-w-0"
                >
                  <div className="relative flex items-center justify-center h-8 w-8">
                    {isCurrent && !shouldReduceMotion && (
                      <motion.span
                        aria-hidden="true"
                        className="absolute inset-0 rounded-full bg-amber-400/50"
                        animate={{scale: [1, 1.65, 1], opacity: [0.75, 0, 0.75]}}
                        transition={{duration: 1.7, repeat: Infinity, ease: 'easeInOut'}}
                      />
                    )}
                    <motion.div
                      animate={{
                        scale: isCurrent ? 1.12 : st.completed ? 1 : 0.92,
                      }}
                      transition={shouldReduceMotion ? {duration: 0} : TIMELINE_SPRING}
                      className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full border-2 text-[11px] font-black transition-colors ${
                        st.completed
                          ? 'border-emerald-500 bg-gradient-to-br from-emerald-500 to-teal-500 text-white shadow-[0_0_14px_rgba(16,185,129,0.45)]'
                          : isCurrent
                            ? 'border-amber-500 bg-amber-400 text-stone-950 shadow-[0_0_16px_rgba(245,158,11,0.65)]'
                            : 'border-stone-300 bg-white text-stone-400'
                      }`}
                    >
                      {st.completed ? (
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      ) : (
                        <span className="tabular-nums">{idx + 1}</span>
                      )}
                    </motion.div>
                  </div>
                  <span
                    className={`text-[10px] sm:text-[11px] font-extrabold leading-tight truncate max-w-full ${
                      st.completed
                        ? 'text-emerald-700'
                        : isCurrent
                          ? 'text-amber-700'
                          : 'text-stone-400'
                    }`}
                  >
                    {st.label}
                  </span>
                </motion.div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* Continuous Spring Progress Bar */}
          <div className="relative h-2 rounded-full bg-stone-200 overflow-hidden">
            <motion.div
              className={`h-full w-full origin-left rounded-full ${
                isAllDone
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-500 shadow-[0_0_12px_rgba(16,185,129,0.55)]'
                  : 'bg-gradient-to-r from-emerald-500 via-teal-400 to-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.5)]'
              }`}
              initial={{scaleX: 0}}
              animate={{scaleX: Math.max(0.08, progressRatio)}}
              transition={shouldReduceMotion ? {duration: 0} : TIMELINE_SPRING}
            />
          </div>

          {/* 8-Stage Spring Animated Grid */}
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
            {stages.map((st, idx) => {
              const isCurrent = !isAllDone && !st.completed && idx === focusIndex;
              return (
                <motion.div
                  key={st.key}
                  initial={shouldReduceMotion ? false : {opacity: 0, y: 6}}
                  animate={{opacity: 1, y: isCurrent ? -1.5 : 0}}
                  transition={{...TIMELINE_SPRING, delay: shouldReduceMotion ? 0 : idx * 0.03}}
                  className="flex flex-col items-center gap-1 text-center min-w-0"
                >
                  <div className="relative flex h-6 w-full items-center justify-center">
                    <div
                      className={`h-2 w-full rounded-full transition-colors ${
                        st.completed
                          ? 'bg-gradient-to-r from-emerald-500 to-teal-500 shadow-[0_0_10px_rgba(16,185,129,0.4)]'
                          : isCurrent
                            ? 'bg-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.75)]'
                            : 'bg-stone-200'
                      }`}
                    />
                    {isCurrent && (
                      <>
                        {!shouldReduceMotion && (
                          <motion.span
                            aria-hidden="true"
                            className="absolute h-4 w-4 rounded-full bg-amber-400/55"
                            animate={{scale: [0.9, 1.85, 0.9], opacity: [0.85, 0, 0.85]}}
                            transition={{duration: 1.5, repeat: Infinity, ease: 'easeInOut'}}
                          />
                        )}
                        <motion.span
                          aria-hidden="true"
                          animate={shouldReduceMotion ? undefined : {scale: [1, 1.15, 1]}}
                          transition={{duration: 1.5, repeat: Infinity, ease: 'easeInOut'}}
                          className="absolute h-3.5 w-3.5 rounded-full border-2 border-white bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.85)]"
                        />
                      </>
                    )}
                    {st.completed && (
                      <motion.span
                        initial={shouldReduceMotion ? false : {scale: 0}}
                        animate={{scale: 1}}
                        transition={TIMELINE_SPRING}
                        aria-hidden="true"
                        className="absolute flex h-4 w-4 items-center justify-center rounded-full border border-white bg-emerald-600 text-white shadow-xs"
                      >
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </motion.span>
                    )}
                  </div>
                  <div
                    className={`text-[10px] font-bold leading-tight truncate max-w-full ${
                      st.completed
                        ? 'text-stone-950'
                        : isCurrent
                          ? 'text-amber-700 font-extrabold'
                          : 'text-stone-400'
                    }`}
                  >
                    {st.label}
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
