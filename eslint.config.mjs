import { globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

const config = [
  ...nextVitals,
  globalIgnores(["gift-runtime/snow-globe/*/three/**", "outputs/**", "tmp/**"])
];

export default config;
