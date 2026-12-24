import type { Variants, Transition } from 'framer-motion';

export const DS_EASE = [0.16, 1, 0.3, 1] as const;

export const DS_SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 440,
  damping: 32,
  mass: 0.7,
};

export const DS_SPRING_SOFT: Transition = {
  type: 'spring',
  stiffness: 280,
  damping: 26,
  mass: 0.85,
};

export const fadeInUp: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.28, ease: DS_EASE },
  },
  exit: {
    opacity: 0,
    y: -8,
    transition: { duration: 0.16, ease: DS_EASE },
  },
};

export const fadeIn: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.22, ease: DS_EASE },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.14, ease: DS_EASE },
  },
};

export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.96 },
  visible: {
    opacity: 1,
    scale: 1,
    transition: { duration: 0.22, ease: DS_EASE },
  },
  exit: {
    opacity: 0,
    scale: 0.97,
    transition: { duration: 0.14, ease: DS_EASE },
  },
};

export const staggerContainer: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.045,
      delayChildren: 0.02,
    },
  },
};

export const modalOverlay: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.18 } },
  exit: { opacity: 0, transition: { duration: 0.14 } },
};

export const modalPanel: Variants = {
  hidden: { opacity: 0, scale: 0.95, y: 12 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: 0.24, ease: DS_EASE },
  },
  exit: {
    opacity: 0,
    scale: 0.97,
    y: 8,
    transition: { duration: 0.15, ease: DS_EASE },
  },
};

export const drawerPanelRight: Variants = {
  hidden: { x: '100%', opacity: 0.6 },
  visible: {
    x: 0,
    opacity: 1,
    transition: { duration: 0.28, ease: DS_EASE },
  },
  exit: {
    x: '100%',
    opacity: 0.6,
    transition: { duration: 0.2, ease: DS_EASE },
  },
};

export const drawerPanelLeft: Variants = {
  hidden: { x: '-100%', opacity: 0.6 },
  visible: {
    x: 0,
    opacity: 1,
    transition: { duration: 0.28, ease: DS_EASE },
  },
  exit: {
    x: '-100%',
    opacity: 0.6,
    transition: { duration: 0.2, ease: DS_EASE },
  },
};

export const drawerPanelBottom: Variants = {
  hidden: { y: '100%', opacity: 0.7 },
  visible: {
    y: 0,
    opacity: 1,
    transition: { duration: 0.28, ease: DS_EASE },
  },
  exit: {
    y: '100%',
    opacity: 0.7,
    transition: { duration: 0.18, ease: DS_EASE },
  },
};

export const cardLift = {
  whileHover: { y: -2, transition: { duration: 0.18, ease: DS_EASE } },
  whileTap: { scale: 0.985, transition: { duration: 0.1 } },
};

export const springTap = {
  whileTap: { scale: 0.96, transition: DS_SPRING_SNAPPY },
};

export const statusPulse = {
  animate: {
    scale: [1, 1.15, 1],
    opacity: [0.9, 1, 0.9],
    transition: { duration: 1.8, repeat: Infinity, ease: 'easeInOut' as const },
  },
};
