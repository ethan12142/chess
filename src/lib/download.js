import { localDateKey } from "@/lib/dates";

/**
 * Save text as a JSON file download, named `<name>-<YYYY-MM-DD>.json`.
 * @param {string} json file contents
 * @param {string} name file name prefix
 */
export const downloadJson = (json, name) => {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${name}-${localDateKey(Date.now())}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
};
