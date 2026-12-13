"use client";

import { useEffect, useRef } from "react";

/**
 * The landing page's scroll effects: the progress line, the header's
 * background, the hero screen's tilt and reveal-on-scroll. The page itself
 * stays a server component; this only marks up what is already there.
 */
export function LandingMotion() {
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = bar.current?.closest<HTMLElement>(".lp");
    if (!root) {
      return;
    }

    const tilt = root.querySelector<HTMLElement>(".lp-tilt");
    let frame = 0;

    const update = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (bar.current) {
        bar.current.style.transform = `scaleX(${max > 0 ? Math.min(1, window.scrollY / max) : 0})`;
      }
      root.toggleAttribute("data-scrolled", window.scrollY > 24);

      const flat = Math.min(1, window.scrollY / (window.innerHeight * 0.55));
      tilt?.style.setProperty("--tilt", `${(1 - flat) * 11}deg`);
      tilt?.style.setProperty("--tilt-scale", String(0.955 + flat * 0.045));
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(update);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          // Also show anything already scrolled past, such as after a jump link.
          if (entry.isIntersecting || entry.boundingClientRect.top < 0) {
            entry.target.setAttribute("data-shown", "");
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    root.querySelectorAll("[data-reveal]").forEach((element) => observer.observe(element));
    root.setAttribute("data-ready", "");

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return <div ref={bar} aria-hidden="true" className="lp-progress" />;
}
