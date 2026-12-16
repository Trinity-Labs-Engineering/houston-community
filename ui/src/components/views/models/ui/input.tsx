/**
 * Overview: This file defines part of the components/ui/input.tsx module used by the app UI/runtime.
 */
import * as React from "react";

import { cn } from "./utils";

/**
 * Handle Input behavior for this module.
 */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  // Render the UI tree for the current state and props.
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input flex h-14 w-full min-w-0 rounded-xl border px-4 py-3 text-base bg-input-background transition-[color,box-shadow] outline-none file:inline-flex file:h-10 file:border-0 file:bg-transparent file:text-base file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
