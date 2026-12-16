/**
 * Overview: This file defines part of the components/ui/utils.ts module used by the app UI/runtime.
 */
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Handle cn behavior for this module.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
