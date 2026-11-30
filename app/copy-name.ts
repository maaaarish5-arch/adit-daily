"use client";

// Click a student's name to copy it, on Check-in and the P0 tab.

import { useState } from "react";

export function useCopyName() {
  /** The student whose name was just copied. */
  const [copiedName, setCopiedName] = useState<string | null>(null);
  const copyName = async (id: string, name: string) => {
    // First name only: no "Dr.", no surname.
    const text = name
      .replace(/^\s*dr(\.\s*|\s+)/i, "")
      .trim()
      .split(/\s+/)[0]
      .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedName(id);
      setTimeout(() => setCopiedName((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      setCopiedName(null);
    }
  };
  return { copiedName, copyName };
}
