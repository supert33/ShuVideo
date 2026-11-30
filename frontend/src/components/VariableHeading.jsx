import React, { useEffect, useRef } from 'react';

/**
 * VariableHeading — Recreates Extrafazant's signature interactive proximity
 * font-weight / scale / lift effect (`data-font-weight-hover`, `data-radius="400"`).
 */
export default function VariableHeading({
  topLine = 'BRINGS YOUR PITCH',
  bottomPrefix = 'INTO ',
  bottomSerif = 'MOTION',
  radius = 380,
}) {
  const containerRef = useRef(null);
  const charsRef = useRef([]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let mouseX = -9999;
    let mouseY = -9999;
    let rafId = null;

    const updateChars = () => {
      charsRef.current.forEach((el) => {
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dist = Math.hypot(mouseX - cx, mouseY - cy);
        const isAlt = el.dataset.alt === 'true';

        if (dist < radius) {
          const factor = Math.pow(1 - dist / radius, 1.45); // 0..1 proximity
          if (isAlt) {
            // Editorial serif morphs from thin (300) -> bold (800) + slight italic lift
            const weight = Math.round(300 + factor * 500);
            const lift = -factor * 8;
            const scaleY = 1 + factor * 0.08;
            const skewX = -factor * 6;
            el.style.fontWeight = String(weight);
            el.style.transform = `translate3d(0, ${lift.toFixed(1)}px, 0) scaleY(${scaleY.toFixed(3)}) skewX(${skewX.toFixed(1)}deg)`;
            el.style.color = factor > 0.35 ? '#0026FF' : '';
          } else {
            // Neo-grotesque sans morphs from heavy (800) -> light (250) + compression
            const weight = Math.round(850 - factor * 550);
            const lift = -factor * 6;
            const scaleX = 1 - factor * 0.06;
            const scaleY = 1 + factor * 0.05;
            el.style.fontWeight = String(weight);
            el.style.transform = `translate3d(0, ${lift.toFixed(1)}px, 0) scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)})`;
            el.style.color = factor > 0.55 ? '#0026FF' : '';
          }
        } else {
          el.style.fontWeight = isAlt ? '300' : '850';
          el.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
          el.style.color = '';
        }
      });
      rafId = null;
    };

    const onMouseMove = (e) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
      if (!rafId) {
        rafId = requestAnimationFrame(updateChars);
      }
    };

    const onMouseLeave = () => {
      mouseX = -9999;
      mouseY = -9999;
      if (!rafId) {
        rafId = requestAnimationFrame(updateChars);
      }
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    container.addEventListener('mouseleave', onMouseLeave);

    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      container.removeEventListener('mouseleave', onMouseLeave);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [radius]);

  let charIndex = 0;
  const renderChars = (str, isAlt = false) =>
    str.split('').map((ch, idx) => {
      const currentIdx = charIndex++;
      if (ch === ' ') {
        return (
          <span key={`${isAlt ? 'a' : 's'}-${idx}`} className="vf-space">
            &nbsp;
          </span>
        );
      }
      return (
        <span
          key={`${isAlt ? 'a' : 's'}-${idx}`}
          ref={(el) => {
            charsRef.current[currentIdx] = el;
          }}
          data-alt={isAlt ? 'true' : 'false'}
          className={`vf-char ${isAlt ? 'vf-char-serif' : 'vf-char-sans'}`}
        >
          {ch}
        </span>
      );
    });

  return (
    <h1 ref={containerRef} className="extrafazant-hero-h1" aria-label={`${topLine} ${bottomPrefix}${bottomSerif}`}>
      <span className="hero-line-1">{renderChars(topLine, false)}</span>
      <span className="hero-line-2">
        <span className="hero-prefix">{renderChars(bottomPrefix, false)}</span>
        <span className="hero-serif-word">{renderChars(bottomSerif, true)}</span>
      </span>
    </h1>
  );
}
