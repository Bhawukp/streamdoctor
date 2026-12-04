"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** On the home page, Next treats a link to "/" as a no-op, so tell the app to reset instead. */
export function HomeLink({ children, ...props }) {
  const pathname = usePathname();
  return (
    <Link
      href="/"
      {...props}
      onClick={(e) => {
        if (pathname === "/") {
          e.preventDefault();
          window.dispatchEvent(new Event("streamdoctor:home"));
        }
      }}
    >
      {children}
    </Link>
  );
}
