import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

import "@testing-library/jest-dom/vitest";

configure({ asyncUtilTimeout: 8000 });
Object.defineProperty(window, "scrollTo", { configurable: true, value: () => undefined });

afterEach(() => {
  cleanup();
});
