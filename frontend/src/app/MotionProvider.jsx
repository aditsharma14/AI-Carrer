import { LazyMotion, MotionConfig, domAnimation } from 'framer-motion';

// LazyMotion loads framer-motion's smaller feature set (animate, variants, exit, hover/tap, in-view) once, instead of every <motion.*>
// bundling all of it; components import `m as motion`. MotionConfig reducedMotion="user" follows the operating system's "reduce motion"
// setting: sliding and scaling are skipped, fades stay (WCAG 2.3.3).
export function MotionProvider(/** @type {any} */ { children }) {
  return (
    <LazyMotion features={domAnimation}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}
