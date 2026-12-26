import {describe,it,expect} from "vitest";
import {SUPPORTED_LANGUAGES} from "../preferences";
import {nativeCutoverCopy} from "./native-cutover";
describe("native irreversible cutover translations",()=>{
 it("provides all 16 labels in all 26 languages",()=>{const keys=Object.keys(nativeCutoverCopy("en")).sort();const tuples=SUPPORTED_LANGUAGES.map(language=>{const copy=nativeCutoverCopy(language);expect(Object.keys(copy).sort()).toEqual(keys);for(const value of Object.values(copy))expect(value.trim().length,language).toBeGreaterThan(0);return JSON.stringify(copy);});expect(keys).toHaveLength(16);expect(new Set(tuples).size).toBe(26);});
 it("makes permanent closure and historical plaintext explicit",()=>{const copy=nativeCutoverCopy("en");expect(copy.boundary).toContain("every selected device approves");expect(copy.boundary).toContain("permanently closes");expect(copy.boundary).toContain("Old ordinary messages remain server-readable");expect(copy.acknowledge).toContain("cannot be reopened");expect(copy.unavailable).toContain("Ordinary sending remains closed");});
});
