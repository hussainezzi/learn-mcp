// Lets tests import a text file as a string with Vite's ?raw suffix (test/embed.test.ts).
declare module "*.md?raw" {
  const text: string;
  export default text;
}

// Vite's import.meta.glob, used by test/retrieval-eval.test.ts to read every policy file.
interface ImportMeta {
  glob(pattern: string, options: { query: "?raw"; import: "default"; eager: true }): Record<string, string>;
}
