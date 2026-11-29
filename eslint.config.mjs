import nextVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = [
  ...nextVitals,
  {
    ignores: [
      "node_modules/**",
      ".npm-cache/**",
      ".next/**",
      "out/**",
      "build/**",
      "output/**",
      "tmp/**",
      "next-env.d.ts",
    ],
  },
];

export default eslintConfig;
