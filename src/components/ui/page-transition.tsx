"use client";

/**
 * PageTransition — wraps page content with a lightweight CSS fade+slide entrance.
 * Uses the `animate-fade-up` keyframe (respects `prefers-reduced-motion` in globals.css)
 * keyed by pathname so route changes trigger smoothly without JS animation overhead.
 */

import { usePathname } from "next/navigation";

interface PageTransitionProps {
  children: React.ReactNode;
}

export function PageTransition({ children }: PageTransitionProps) {
  const pathname = usePathname();

  return (
    <div key={pathname} className="animate-fade-up">
      {children}
    </div>
  );
}
