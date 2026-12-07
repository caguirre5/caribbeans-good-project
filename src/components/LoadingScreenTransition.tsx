import { motion, useReducedMotion } from 'framer-motion';
import Loader from './Loader';

export default function LoadingScreenTransition() {
  const reducedMotion = useReducedMotion() === true;

  return <motion.div className="coffee-loader-screen-overlay"
    initial={false} animate="open" exit="closed"
    variants={{ open: { opacity: 1 }, closed: { opacity: reducedMotion ? 0 : 1 } }}
    transition={{ duration: reducedMotion ? 0.12 : 0 }}>
    <motion.div className="coffee-loader-screen-surface" variants={{
      open: {
        clipPath: reducedMotion ? 'none' : 'circle(75vmax at 50% 50%)',
        transition: { duration: 0 },
      },
      closed: {
        clipPath: reducedMotion ? 'none' : 'circle(0vmax at 50% 50%)',
        transition: { duration: reducedMotion ? 0 : 0.62, delay: reducedMotion ? 0 : 0.08, ease: [0.65, 0, 0.35, 1] },
      },
    }}>
      <motion.div variants={{
        open: { opacity: 1, y: 0, transition: { duration: reducedMotion ? 0.12 : 0.22, delay: reducedMotion ? 0 : 0.28 } },
        closed: { opacity: 0, y: reducedMotion ? 0 : 8, transition: { duration: 0.12 } },
      }}>
        <Loader variant="screen" />
      </motion.div>
    </motion.div>
  </motion.div>;
}
