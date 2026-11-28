import type { CSSProperties } from "react";
import styles from "./Mascot.module.css";

export type MascotMood = "idle" | "happy"; // happy = ^ ^ eyes (shown while being pulled down, listening, celebrating)

/**
 * What the mascot is doing. Every state is a transform/opacity CSS animation, so it runs on the compositor.
 * - idle: slow breathing
 * - listening: a soft halo; the body follows the voice volume through the inherited `--lv` (0..1) variable
 * - thinking: a wobble plus three bouncing dots
 * - speaking: a mouth and a gentle talking pulse
 * - celebrate: a one-off happy hop with sparkles (e.g. a task was completed)
 */
export type MascotState = "idle" | "listening" | "thinking" | "speaking" | "celebrate";

type Props = {
  size?: number;          // width in px; everything else scales from this
  mood?: MascotMood;
  state?: MascotState;
  /** Change this number to replay the celebrate sparkles. */
  celebrateKey?: number;
  morph?: boolean;        // organic wobble. Defaults to on for big sizes, off for the small one
  squashX?: number;       // 1 = normal
  squashY?: number;
  className?: string;
};

export default function Mascot({
  size = 36,
  mood = "idle",
  state = "idle",
  celebrateKey = 0,
  morph,
  squashX = 1,
  squashY = 1,
  className = "",
}: Props) {
  const big = size >= 80;
  const morphing = morph ?? big;

  const style = {
    width: size,
    height: size * (big ? 1 : 0.88),
    fontSize: size, // children use em, so the whole thing scales with `size`
    "--sx": squashX,
    "--sy": squashY,
  } as CSSProperties;

  return (
    <div className={`${styles.wrap} ${className}`} style={style} data-mood={mood} data-state={state} aria-hidden="true">
      <span className={styles.halo} />
      <div className={styles.body}>
        <div className={`${styles.blob} ${morphing ? styles.morph : ""}`}>
          <div className={styles.eyes}>
            <span className={styles.pills}><i /><i /></span>
            <span className={styles.arcs}><b /><b /></span>
          </div>
          <span className={styles.mouth} />
          <span className={styles.shine} />
        </div>
      </div>
      <span className={styles.dots}><i /><i /><i /></span>
      {state === "celebrate" && (
        <span key={celebrateKey} className={styles.sparkles}>
          <i /><i /><i /><i /><i /><i />
        </span>
      )}
    </div>
  );
}
