// THE COUNTRIES THE STUDIO KNOWS (the same two places as the workbench's forms, form-registry.ts)
//   1. the repo folder countries/ (one JSON file per country, published with the site),
//   2. country files edited in this browser (localStorage). The browser's copy wins: it is the one being worked on;
//      "Download country file" turns it into the file to commit to countries/.
import { readCountry, type CountryFile } from "./merge";

const STORE = "studio-countries"; // localStorage: { "HK": CountryFile, ... }
const files = import.meta.glob<unknown>("../../countries/*.json", { eager: true, import: "default" });

/** The country files in the repo, by country code. A file that cannot be read is left out (see problems()). */
export function publishedCountries(): Record<string, CountryFile> {
  return Object.fromEntries(Object.values(read(files).ok).map(c => [c.country, c]));
}
/** What is wrong with each unreadable file, in words. */
export const problems = (): string[] => [...read(files).bad, ...read(saved()).bad];

function read(raw: Record<string, unknown>) {
  const ok: CountryFile[] = [], bad: string[] = [];
  for (const [name, json] of Object.entries(raw)) {
    try { ok.push(readCountry(json)); } catch (e) { bad.push(`${name.split("/").pop()}: ${(e as Error).message}`); }
  }
  return { ok, bad };
}
function saved(): Record<string, unknown> {
  try { return JSON.parse(localStorage.getItem(STORE) ?? "{}"); } catch { return {}; }
}

/** Every country: the browser's copy where there is one, else the repo's. */
export function allCountries(): Record<string, CountryFile> {
  return { ...publishedCountries(), ...Object.fromEntries(read(saved()).ok.map(c => [c.country, c])) };
}
export const editedHere = (cc: string) => cc in saved();
export function saveCountry(c: CountryFile) {
  try { localStorage.setItem(STORE, JSON.stringify({ ...saved(), [c.country]: c })); } catch { /* not remembered */ }
}
